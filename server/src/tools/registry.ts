// Tool registry: an allow-list of tools (each env-gated), argument validation against each tool's JSON schema,
// timeouts, and the per-turn, per-session and per-day caps. `forTurn` hands the engine a TurnTools for one turn.
// Logs and metrics name the tool and the outcome only: never the arguments (they are visitor content).
import type { ToolCall, ToolSpec, TurnTools, UsageKind } from '../engines/types.ts';
import { cleanUntrusted, wrapError, wrapResult, type ToolSource } from './untrusted.ts';

export type ToolOutcome = 'ok' | 'error' | 'timeout' | 'invalid' | 'unknown' | 'capped' | 'paused';

/** What a tool returns: plain data for the LLM. Strings inside are cleaned (cleanUntrusted) by the tool. */
export type ToolResult = { data: unknown; dropped?: number };

/** Per-turn state shared by the turn's tools (fetch_page may only open this turn's search results). */
export type TurnState = { results: Array<ToolSource & { url: string }> };

export type ToolContext = { signal: AbortSignal; turn: TurnState };

export interface Tool {
  readonly spec: ToolSpec;
  /** paid per call (web_search, news): refused once the spend meter leaves `normal` */
  readonly paid?: boolean;
  /** daily cap on calls (UTC day, persisted with the spend meter) */
  readonly perDay: number;
  run(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}

export type RegistryOptions = {
  maxPerTurn: number;
  maxPerSession: number;
  timeoutMs: number;
  maxResultChars: number;
  /** calls made today by tool (from the spend meter's units) */
  usedToday(tool: string): number;
  /** false = the spend meter is past its soft cap: paid tools pause */
  paidAllowed(): boolean;
  meter(kind: UsageKind, model: string, units: number): void;
  observe?(tool: string, outcome: ToolOutcome, seconds: number): void;
  log?(msg: string): void;
};

export type ToolEvents = { onStart?(tool: string): void; onEnd?(tool: string, outcome: ToolOutcome, ms: number): void };

export class ToolRegistry {
  private tools = new Map<string, Tool>();

  constructor(tools: Tool[], private o: RegistryOptions) {
    for (const t of tools) this.tools.set(t.spec.name, t);
  }

  get names() {
    return [...this.tools.keys()];
  }

  /** a session's call counter, shared by its turns */
  session() {
    return { calls: 0 };
  }

  forTurn(session: { calls: number }, ev: ToolEvents = {}): TurnTools | undefined {
    const available = [...this.tools.values()].filter((t) => this.o.usedToday(t.spec.name) < t.perDay && (!t.paid || this.o.paidAllowed()));
    if (!available.length || session.calls >= this.o.maxPerSession) return undefined;
    const turn: TurnState = { results: [] };
    let calls = 0;
    const remaining = () => Math.max(0, Math.min(this.o.maxPerTurn - calls, this.o.maxPerSession - session.calls));
    return {
      specs: available.map((t) => t.spec),
      remaining,
      run: async (call: ToolCall, signal: AbortSignal) => {
        const tool = this.tools.get(call.name);
        const started = performance.now();
        const done = (outcome: ToolOutcome, content: string) => {
          const ms = performance.now() - started;
          this.o.observe?.(call.name && tool ? call.name : 'unknown', outcome, ms / 1000);
          ev.onEnd?.(tool ? call.name : 'unknown', outcome, Math.round(ms));
          if (outcome !== 'ok') this.o.log?.(`tool ${tool ? call.name : 'unknown'} ${outcome} ${Math.round(ms)}ms`);
          return content;
        };
        if (!tool) return done('unknown', wrapError(call.name.slice(0, 40), 'no such tool'));
        if (remaining() <= 0) return done('capped', wrapError(call.name, 'tool budget used up; answer without it'));
        if (this.o.usedToday(call.name) >= tool.perDay) return done('capped', wrapError(call.name, 'unavailable for the rest of today'));
        if (tool.paid && !this.o.paidAllowed()) return done('paused', wrapError(call.name, 'unavailable right now'));
        let args: Record<string, unknown>;
        try {
          args = JSON.parse(call.arguments || '{}');
          const problem = validate(tool.spec.parameters, args);
          if (problem) throw new Error(problem);
        } catch (err) {
          // invalid arguments still count against the turn, so a model can't loop on them
          calls++;
          return done('invalid', wrapError(call.name, `invalid arguments: ${err instanceof Error ? err.message.slice(0, 120) : 'bad JSON'}`));
        }
        calls++;
        session.calls++;
        this.o.meter('tool', call.name, 1);
        ev.onStart?.(call.name);
        const timeout = AbortSignal.timeout(this.o.timeoutMs);
        const sig = AbortSignal.any([signal, timeout]);
        try {
          const r = await raceAbort(tool.run(args, { signal: sig, turn }), sig);
          const json = wrapResult(call.name, r.data, { dropped: r.dropped });
          // a last length cap on the whole envelope (tools cap their own text well under this)
          return done('ok', json.length > this.o.maxResultChars * 2 ? wrapResult(call.name, cleanUntrusted(JSON.stringify(r.data), this.o.maxResultChars).text) : json);
        } catch (err) {
          const timedOut = timeout.aborted && !signal.aborted;
          return done(timedOut ? 'timeout' : 'error', wrapError(call.name, timedOut ? 'timed out' : 'failed'));
        }
      },
    };
  }
}

function raceAbort<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    p.catch(() => {}); // the call fails too, with nobody waiting for it
    return Promise.reject(new Error('aborted'));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new Error('aborted'));
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

type Schema = {
  type?: string;
  properties?: Record<string, Schema>;
  required?: string[];
  enum?: unknown[];
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  additionalProperties?: boolean;
};

/** A small JSON-schema subset (what the tool specs use); returns the first problem, or null. */
export function validate(schema: Schema, value: unknown, path = 'args'): string | null {
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return `${path} must be an object`;
    const obj = value as Record<string, unknown>;
    for (const r of schema.required ?? []) if (obj[r] === undefined || obj[r] === null || obj[r] === '') return `${path}.${r} is required`;
    for (const [k, v] of Object.entries(obj)) {
      const sub = schema.properties?.[k];
      if (!sub) {
        if (schema.additionalProperties === false) return `${path}.${k} is not allowed`;
        continue;
      }
      if (v === undefined || v === null) continue;
      const p = validate(sub, v, `${path}.${k}`);
      if (p) return p;
    }
    return null;
  }
  if (schema.enum && !schema.enum.includes(value)) return `${path} must be one of ${schema.enum.join(', ')}`;
  if (schema.type === 'string') {
    if (typeof value !== 'string') return `${path} must be a string`;
    if (schema.minLength !== undefined && value.length < schema.minLength) return `${path} is too short`;
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return `${path} is too long`;
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) return `${path} has the wrong format`;
  }
  if (schema.type === 'integer' || schema.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value) || (schema.type === 'integer' && !Number.isInteger(value))) return `${path} must be a ${schema.type}`;
    if (schema.minimum !== undefined && value < schema.minimum) return `${path} is below ${schema.minimum}`;
    if (schema.maximum !== undefined && value > schema.maximum) return `${path} is above ${schema.maximum}`;
  }
  if (schema.type === 'boolean' && typeof value !== 'boolean') return `${path} must be a boolean`;
  return null;
}

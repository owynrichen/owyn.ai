// Daily spend meter and cap state machine. Every paid call records its units (tokens, characters, audio seconds);
// the day's estimated USD total decides the service state for everyone:
//   normal -> text_only (soft cap: no TTS, the most expensive part) -> closed (hard cap: no turns at all)
// The day is the UTC date (Workers AI's free allocation also resets at 00:00 UTC); a new day starts at normal.
// Counters persist to a small JSON file (SPEND_STATE_FILE, a PVC in the cluster) so a restart doesn't reset the cap.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { unitPrice, type PriceTable, type UsageKind } from './prices.ts';
import type { ServiceState } from '../../../shared/protocol.ts';

export type SpendOptions = {
  dailyBudgetUsd: number;
  softCapFraction: number;
  prices: PriceTable;
  stateFile?: string;
  now?: () => number;
  /** how long to batch writes, ms */
  flushDelayMs?: number;
};

type Saved = { day: string; usd: number; units: Record<string, number>; usdBy: Record<string, number> };

export class SpendMeter {
  private s: Saved;
  private listeners: Array<(state: ServiceState, prev: ServiceState) => void> = [];
  private timer: NodeJS.Timeout | null = null;
  private last: ServiceState;
  private now: () => number;

  constructor(private o: SpendOptions) {
    this.now = o.now ?? Date.now;
    this.s = this.load() ?? this.fresh();
    this.last = this.computeState();
  }

  private day() {
    return new Date(this.now()).toISOString().slice(0, 10);
  }

  private fresh(): Saved {
    return { day: this.day(), usd: 0, units: {}, usdBy: {} };
  }

  private load(): Saved | null {
    if (!this.o.stateFile) return null;
    try {
      const s = JSON.parse(readFileSync(this.o.stateFile, 'utf8')) as Saved;
      if (typeof s.usd === 'number' && s.day === this.day()) return { ...s, units: s.units ?? {}, usdBy: s.usdBy ?? {} };
    } catch {
      // missing or unreadable: start the day at zero
    }
    return null;
  }

  private rollover() {
    if (this.s.day !== this.day()) {
      this.s = this.fresh();
      this.scheduleSave();
    }
  }

  private computeState(): ServiceState {
    const b = this.o.dailyBudgetUsd;
    if (this.s.usd >= b) return 'closed';
    if (this.s.usd >= b * this.o.softCapFraction) return 'text_only';
    return 'normal';
  }

  get state(): ServiceState {
    this.rollover();
    const st = this.computeState();
    if (st !== this.last) {
      const prev = this.last;
      this.last = st;
      for (const l of this.listeners) l(st, prev);
    }
    return st;
  }

  get spentUsd() {
    this.rollover();
    return this.s.usd;
  }

  get budgetUsd() {
    return this.o.dailyBudgetUsd;
  }

  /** day totals by `<kind>:<model>`: units and USD */
  get breakdown() {
    this.rollover();
    return { units: { ...this.s.units }, usd: { ...this.s.usdBy } };
  }

  onChange(fn: (state: ServiceState, prev: ServiceState) => void) {
    this.listeners.push(fn);
  }

  /** Records usage and returns its estimated cost. */
  record(kind: UsageKind, model: string, units: number): number {
    if (!(units > 0)) return 0;
    this.rollover();
    const usd = units * unitPrice(this.o.prices, kind, model);
    const key = `${kind}:${model}`;
    this.s.units[key] = (this.s.units[key] ?? 0) + units;
    this.s.usdBy[key] = (this.s.usdBy[key] ?? 0) + usd;
    this.s.usd += usd;
    this.scheduleSave();
    void this.state; // fire listeners on a transition
    return usd;
  }

  private scheduleSave() {
    if (!this.o.stateFile || this.timer) return;
    this.timer = setTimeout(() => this.flush(), this.o.flushDelayMs ?? 2000);
    this.timer.unref?.();
  }

  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.o.stateFile) return;
    try {
      mkdirSync(dirname(this.o.stateFile), { recursive: true });
      const tmp = `${this.o.stateFile}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.s));
      renameSync(tmp, this.o.stateFile);
    } catch (err) {
      console.error('spend state write failed:', err instanceof Error ? err.message : err);
    }
  }
}

/** Rough token count when a provider doesn't report usage: ~4 characters per token, rounded up. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

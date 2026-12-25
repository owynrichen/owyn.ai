// Recipe values tuned by hand in the scene editor's Expressions panel: each expression's level and per-key weights.
// They change the library in place, so the director's automatic expressions use them too, and are saved on this
// device as the difference from expressions.json (the same JSON the panel copies and imports).
import { EXPRESSIONS_LIBRARY, type Expression } from './expressions';

export const TUNING_KEY = 'owyn:expressions';
export const TUNING_VERSION = 1;
export const MAX_LEVEL = 1.5;
export const MAX_WEIGHT = 1;

export type TuningDiff = { v: number; expressions: Record<string, { level?: number; weights?: Record<string, number> }> };
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const round = (v: number, max: number) => Math.round(Math.min(max, Math.max(0, v)) * 100) / 100;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export class ExpressionTuning {
  private defaults: Map<string, { level: number; weights: Record<string, number> }>;

  constructor(readonly library: Expression[] = EXPRESSIONS_LIBRARY, private storage: Store | null = safeStorage()) {
    this.defaults = new Map(library.map((e) => [e.id, { level: e.level, weights: { ...e.weights } }]));
    try {
      const saved = this.storage?.getItem(TUNING_KEY);
      // lenient: what the library no longer has is skipped
      if (saved) this.apply(JSON.parse(saved), false);
    } catch {
      // unreadable or another version: the defaults
    }
  }

  setLevel(id: string, level: number) {
    const e = this.find(id);
    if (!e || !Number.isFinite(level)) return;
    e.level = round(level, MAX_LEVEL);
    this.save();
  }

  setWeight(id: string, key: string, weight: number) {
    const e = this.find(id);
    if (!e || !(key in e.weights) || !Number.isFinite(weight)) return;
    e.weights[key] = round(weight, MAX_WEIGHT);
    this.save();
  }

  /** Back to expressions.json: one expression, or all. */
  reset(id?: string) {
    for (const e of this.library) {
      const d = this.defaults.get(e.id)!;
      if (id && e.id !== id) continue;
      e.level = d.level;
      Object.assign(e.weights, d.weights);
    }
    this.save();
  }

  /** Only what differs from expressions.json. */
  diff(): TuningDiff {
    const out: TuningDiff = { v: TUNING_VERSION, expressions: {} };
    for (const e of this.library) {
      const d = this.defaults.get(e.id)!;
      const weights = Object.fromEntries(Object.entries(e.weights).filter(([k, w]) => w !== d.weights[k]));
      const changed = { ...(e.level !== d.level && { level: e.level }), ...(Object.keys(weights).length > 0 && { weights }) };
      if (Object.keys(changed).length) out.expressions[e.id] = changed;
    }
    return out;
  }

  export(): string {
    return JSON.stringify(this.diff());
  }

  /** Replaces the tuning with a pasted diff; throws (and changes nothing) if any of it is wrong. */
  import(text: string) {
    this.apply(JSON.parse(text), true);
    this.save();
  }

  private apply(data: unknown, strict: boolean) {
    if (!isObject(data) || data.v !== TUNING_VERSION || !isObject(data.expressions)) throw new Error(`expected {"v":${TUNING_VERSION},"expressions":{...}}`);
    const changes: Array<() => void> = [];
    const bad = (what: string) => {
      if (strict) throw new Error(what);
    };
    const num = (v: unknown, max: number): v is number => typeof v === 'number' && v >= 0 && v <= max;
    for (const [id, x] of Object.entries(data.expressions)) {
      const e = this.find(id);
      if (!e || !isObject(x)) {
        bad(`unknown expression ${id}`);
        continue;
      }
      if (x.level !== undefined) {
        const level = x.level;
        if (num(level, MAX_LEVEL)) changes.push(() => (e.level = level));
        else bad(`${id}: level must be 0-${MAX_LEVEL}`);
      }
      for (const [k, w] of Object.entries(isObject(x.weights) ? x.weights : {})) {
        if (Object.hasOwn(e.weights, k) && num(w, MAX_WEIGHT)) changes.push(() => (e.weights[k] = w));
        else bad(`${id}: ${k} is not a key of this recipe with a weight 0-${MAX_WEIGHT}`);
      }
    }
    for (const e of this.library) {
      const d = this.defaults.get(e.id)!;
      e.level = d.level;
      Object.assign(e.weights, d.weights);
    }
    for (const change of changes) change();
  }

  private find(id: string) {
    return this.library.find((e) => e.id === id);
  }

  private save() {
    try {
      const diff = this.diff();
      if (Object.keys(diff.expressions).length) this.storage?.setItem(TUNING_KEY, JSON.stringify(diff));
      else this.storage?.removeItem(TUNING_KEY);
    } catch {
      // private mode: the tuning just isn't remembered
    }
  }
}

function safeStorage(): Store | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

let shared: ExpressionTuning | null = null;
/** The page's tuning of the library (applied on first use). */
export function expressionTuning(): ExpressionTuning {
  return (shared ??= new ExpressionTuning());
}

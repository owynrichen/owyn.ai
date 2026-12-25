// Named sets of face pulls, per head, to switch between: the built-in ones (src/pullpresets.json, fitted by
// tools/lipsync/pullfit.ts) and the ones saved on this device. See docs/architecture/client.md "Face pulls".
import { LIMITS, NO_PULL, parsePulls, type Pull, type Pulls } from './facepulls';
import built from './pullpresets.json';

export type Preset = { id: string; name: string; pulls: Pulls; builtin?: boolean };

export const PRESETS_KEY = 'owyn:pullpresets';
export const PRESETS_VERSION = 1;
/** where the changes go that were on the face when another preset was chosen */
export const UNSAVED = 'unsaved changes';

type Built = { owyn?: unknown; video?: unknown; b9?: unknown };
const BUILT = built as Record<string, Built>;
/** heads whose smile and lip keys are another head's: they take its presets */
const SAME_KEYS: Record<string, string> = { 'head-owyn-b11': 'head-owyn-b10', 'head-owyn-b12': 'head-owyn-b10' };

/** halfway between two sets, value by value (a value left out is its default) */
export function midway(a: Pulls, b: Pulls): Pulls {
  const out: Pulls = {};
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const e: Partial<Pull> = {};
    for (const f of Object.keys(LIMITS) as Array<keyof Pull>) {
      const v = Math.round(((a[key]?.[f] ?? NO_PULL[f]) + (b[key]?.[f] ?? NO_PULL[f])) * 50) / 100;
      if (v !== NO_PULL[f]) e[f] = v;
    }
    if (Object.keys(e).length) out[key] = e;
  }
  return out;
}

/** The presets that come with a head. */
export function builtins(head: string): Preset[] {
  const b = BUILT[SAME_KEYS[head] ?? head];
  const make = (id: string, name: string, pulls: Pulls): Preset => ({ id, name, pulls, builtin: true });
  if (!b) return [make('plain', 'As it came', {})];
  const owyn = parsePulls(b.owyn ?? {}), video = b.video ? parsePulls(b.video) : null;
  const older = b.b9 ? parsePulls(b.b9) : {};
  const baked = !b.owyn;
  return [
    make('owyn', baked ? 'Owyn (b10 baked)' : 'Owyn (his pulls)', owyn),
    make('b9', 'b9 default', older),
    ...(video ? [make('video', 'Video match', video), make('mid', 'Midpoint', midway(owyn, video))] : []),
  ];
}

const same = (a: Pulls, b: Pulls) => {
  const norm = (p: Pulls) => JSON.stringify(Object.keys(p).sort().map((k) => [k, (Object.keys(LIMITS) as Array<keyof Pull>).map((f) => p[k]?.[f] ?? NO_PULL[f])]));
  return norm(a) === norm(b);
};

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Checks a list of saved presets; throws on the first thing wrong. */
function parsePresets(data: unknown): Array<{ name: string; pulls: Pulls }> {
  if (!Array.isArray(data)) throw new Error('expected a list of presets');
  return data.map((x) => {
    if (!isObject(x) || typeof x.name !== 'string' || !x.name.trim() || x.name.length > 40) throw new Error('a preset needs a name (up to 40 characters)');
    return { name: x.name.trim(), pulls: parsePulls(x.pulls) };
  });
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export class PresetStore {
  private heads: Record<string, Array<{ name: string; pulls: Pulls }>> = {};

  constructor(private storage: Store | null = safeStorage()) {
    try {
      const saved: unknown = JSON.parse(this.storage?.getItem(PRESETS_KEY) ?? 'null');
      if (!isObject(saved) || saved.v !== PRESETS_VERSION || !isObject(saved.heads)) return;
      for (const [head, x] of Object.entries(saved.heads)) {
        try {
          this.heads[head] = parsePresets(x);
        } catch {
          // no longer valid: that head has only the built-in ones
        }
      }
    } catch {
      // unreadable: only the built-in ones
    }
  }

  /** built-in first, then the saved ones */
  list(head: string): Preset[] {
    return [...builtins(head), ...(this.heads[head] ?? []).map((p) => ({ id: `user:${p.name}`, ...p }))];
  }

  /** the preset these pulls are, if any */
  match(head: string, pulls: Pulls): Preset | undefined {
    return this.list(head).find((p) => same(p.pulls, pulls));
  }

  /** Saves under `name` (replaces a saved one of that name). Built-in names are taken. */
  save(head: string, name: string, pulls: Pulls): Preset {
    const n = this.check(head, name);
    this.write(head, [...(this.heads[head] ?? []).filter((p) => p.name !== n), { name: n, pulls: structuredClone(pulls) }]);
    return this.list(head).find((p) => p.name === n)!;
  }

  rename(head: string, name: string, to: string) {
    const n = this.check(head, to);
    if (this.heads[head]?.some((p) => p.name === n && p.name !== name)) throw new Error(`there is already a preset "${n}"`);
    this.write(head, (this.heads[head] ?? []).map((p) => (p.name === name ? { ...p, name: n } : p)));
  }

  delete(head: string, name: string) {
    this.write(head, (this.heads[head] ?? []).filter((p) => p.name !== name));
  }

  /** this head's saved presets, as JSON */
  export(head: string): string {
    return JSON.stringify({ v: PRESETS_VERSION, head, presets: this.heads[head] ?? [] });
  }

  /** Adds (or replaces by name) the presets of a pasted file; throws and changes nothing if any of it is wrong. */
  import(head: string, text: string): number {
    const x: unknown = JSON.parse(text);
    if (!isObject(x) || x.v !== PRESETS_VERSION) throw new Error(`expected {"v":${PRESETS_VERSION},"head":"...","presets":[...]}`);
    const made = parsePresets(x.presets);
    for (const p of made) this.check(head, p.name);
    for (const p of made) this.save(head, p.name, p.pulls);
    return made.length;
  }

  private check(head: string, name: string) {
    const n = name.trim();
    if (!n || n.length > 40) throw new Error('a preset needs a name (up to 40 characters)');
    if (builtins(head).some((p) => p.name.toLowerCase() === n.toLowerCase())) throw new Error(`"${n}" is a built-in preset`);
    return n;
  }

  private write(head: string, list: Array<{ name: string; pulls: Pulls }>) {
    const { [head]: _, ...others } = this.heads;
    this.heads = list.length ? { ...others, [head]: list } : others;
    try {
      if (Object.keys(this.heads).length) this.storage?.setItem(PRESETS_KEY, JSON.stringify({ v: PRESETS_VERSION, heads: this.heads }));
      else this.storage?.removeItem(PRESETS_KEY);
    } catch {
      // private mode: not remembered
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

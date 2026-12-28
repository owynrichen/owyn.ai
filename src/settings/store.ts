// Resolves the settings in registry.ts: URL param > saved on this device > default. Saved values live in
// localStorage under one namespaced, versioned key and hold only setting values (no personal data).
import { SETTINGS, SETTING, formatValue, parseValue, validate, type SettingDef, type SettingValue, type GroupId } from './registry';

export const STORAGE_KEY = 'owyn:settings';
export const STORAGE_VERSION = 1;
/** the pre-registry key (captions, mode, volume), migrated once */
const LEGACY_KEY = 'owyn.settings';

export type Source = 'url' | 'saved' | 'default';
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Saved = { v: number; values: Record<string, SettingValue>; advanced?: boolean };

export type SettingsOptions = { search?: string; storage?: Store | null; dev?: boolean };

export class Settings {
  private url = new Map<string, SettingValue>();
  private saved: Record<string, SettingValue> = {};
  /** `session` settings changed on this page view; never saved */
  private visit: Record<string, SettingValue> = {};
  private listeners = new Map<string, Set<(v: SettingValue) => void>>();
  /** settings changed this session that only apply on reload */
  readonly pending = new Set<string>();
  advanced = false;
  readonly dev: boolean;
  private storage: Store | null;

  constructor(o: SettingsOptions = {}) {
    this.storage = o.storage === undefined ? safeStorage() : o.storage;
    this.dev = o.dev ?? false;
    const q = new URLSearchParams(o.search ?? '');
    for (const d of SETTINGS) {
      for (const name of d.url) {
        const raw = q.get(name);
        if (raw === null) continue;
        const v = parseValue(d, raw);
        if (v !== undefined) {
          this.url.set(d.key, v);
          break;
        }
      }
    }
    this.load();
  }

  private load() {
    let data: Saved | null = null;
    try {
      data = JSON.parse(this.storage?.getItem(STORAGE_KEY) ?? 'null');
      if (!data) {
        const legacy = JSON.parse(this.storage?.getItem(LEGACY_KEY) ?? 'null');
        if (legacy && typeof legacy === 'object') data = { v: STORAGE_VERSION, values: pick(legacy, ['captions', 'mode', 'volume']) };
      }
    } catch {
      data = null;
    }
    if (!data || data.v !== STORAGE_VERSION || typeof data.values !== 'object') return;
    this.advanced = data.advanced === true;
    for (const [k, raw] of Object.entries(data.values ?? {})) {
      const d = SETTING[k];
      const v = d ? validate(d, raw) : undefined;
      if (d && !d.session && v !== undefined && v !== null) this.saved[k] = v;
    }
  }

  private persist() {
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify({ v: STORAGE_VERSION, values: this.saved, advanced: this.advanced || undefined }));
    } catch {
      // private mode: settings just aren't remembered
    }
  }

  /** ?debug=1 (or saved) or the panel's Advanced switch: developer settings show and debug-only ones take effect. */
  get unlocked(): boolean {
    return this.raw('debug') === true || this.advanced;
  }

  /** Whether a setting is in effect on this page (debug-only ones need debug/advanced, dev-only ones a dev build). */
  effective(d: SettingDef): boolean {
    if (d.devOnly && !this.dev) return false;
    if (d.debugOnly && !this.unlocked) return false;
    return true;
  }

  private raw(key: string): SettingValue {
    const d = def(key);
    if (this.url.has(key)) return this.url.get(key)!;
    if (key in this.visit) return this.visit[key]!;
    if (key in this.saved) return this.saved[key]!;
    return d.default;
  }

  /** The value in effect; null = auto. */
  get(key: string): SettingValue {
    const d = def(key);
    return this.effective(d) ? this.raw(key) : d.default;
  }
  bool(key: string): boolean | null {
    return this.get(key) as boolean | null;
  }
  num(key: string): number | null {
    return this.get(key) as number | null;
  }
  str(key: string): string | null {
    return this.get(key) as string | null;
  }

  source(key: string): Source {
    if (this.url.has(key)) return 'url';
    return key in this.saved || key in this.visit ? 'saved' : 'default';
  }

  /** Saves a value for this device (null or the default clears it). A URL value is overridden for this page view. */
  set(key: string, value: SettingValue) {
    const d = def(key);
    const v = validate(d, value);
    if (v === undefined) return;
    const before = this.get(key);
    this.url.delete(key);
    const into = d.session ? this.visit : this.saved;
    if (v === null || v === d.default) delete into[key];
    else into[key] = v;
    this.persist();
    this.changed(d, before);
  }

  reset(key: string) {
    this.set(key, def(key).default);
  }

  resetGroup(group: GroupId) {
    for (const d of SETTINGS) if (d.group === group) this.reset(d.key);
  }

  resetAll() {
    for (const d of SETTINGS) this.reset(d.key);
  }

  setAdvanced(on: boolean) {
    this.advanced = on;
    this.persist();
  }

  private changed(d: SettingDef, before: SettingValue) {
    const now = this.get(d.key);
    if (now === before) return;
    if (d.apply === 'reload') this.pending.add(d.key);
    for (const fn of this.listeners.get(d.key) ?? []) fn(now);
    for (const fn of this.listeners.get('*') ?? []) fn(now);
  }

  /** Calls `fn` when the setting changes (key '*': any). Returns an unsubscribe. */
  on(key: string, fn: (v: SettingValue) => void): () => void {
    let set = this.listeners.get(key);
    if (!set) this.listeners.set(key, (set = new Set()));
    set.add(fn);
    return () => set!.delete(fn);
  }

  /**
   * The non-default values in effect as URL params (the module parsers in camera/, attract/, kiosk.ts and
   * scenedebug/ read these), so a saved setting behaves exactly like its URL param.
   */
  params(): URLSearchParams {
    const p = new URLSearchParams();
    for (const d of SETTINGS) {
      if (this.source(d.key) === 'default' || !this.effective(d)) continue;
      const v = this.raw(d.key);
      if (v !== null) p.set(d.url[0]!, formatValue(d, v));
    }
    return p;
  }

  /** `base` with every non-default setting as a query, e.g. for the kiosk's URL. */
  shareUrl(base: string, extra: Record<string, string> = {}): string {
    const u = new URL(base);
    u.search = '';
    const p = this.params();
    for (const [k, v] of Object.entries(extra)) p.set(k, v);
    u.search = p.toString();
    return u.toString();
  }
}

function def(key: string): SettingDef {
  const d = SETTING[key];
  if (!d) throw new Error(`unknown setting ${key}`);
  return d;
}

function pick(o: Record<string, unknown>, keys: string[]): Record<string, SettingValue> {
  const out: Record<string, SettingValue> = {};
  for (const k of keys) if (k in o) out[k] = o[k] as SettingValue;
  return out;
}

function safeStorage(): Store | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

let shared: Settings | null = null;
/** The page's settings (resolved once from location.search and localStorage). */
export function settings(): Settings {
  return (shared ??= new Settings({ search: globalThis.location?.search ?? '', dev: import.meta.env?.DEV ?? false }));
}

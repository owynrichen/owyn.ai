import { describe, expect, it } from 'vitest';
import { SETTINGS, SETTING, parseValue, validate } from './registry';
import { Settings, STORAGE_KEY } from './store';

function mem(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}

describe('settings registry', () => {
  it('has unique keys and URL names, and sane definitions', () => {
    const keys = new Set<string>();
    const urls = new Set<string>();
    for (const d of SETTINGS) {
      expect(keys.has(d.key), d.key).toBe(false);
      keys.add(d.key);
      for (const u of d.url) {
        expect(urls.has(u), u).toBe(false);
        urls.add(u);
      }
      if (d.type === 'number') {
        expect(d.min).toBeLessThan(d.max);
        if (d.default !== null) expect(validate(d, d.default)).toBe(d.default);
      }
      if (d.type === 'enum' && d.default !== null) expect(d.options.some((o) => o.value === d.default)).toBe(true);
    }
  });

  it('wind controls are public, in View right under Wind, with a compass and a Custom preset', () => {
    const keys = SETTINGS.map((d) => d.key);
    const i = keys.indexOf('wind');
    expect(keys.slice(i, i + 5)).toEqual(['wind', 'windstrength', 'winddir', 'windgust', 'windviz']);
    for (const k of keys.slice(i, i + 5)) expect([SETTING[k]!.public, SETTING[k]!.group, SETTING[k]!.apply]).toEqual([true, 'view', 'live']);
    expect(SETTING.winddir!.type === 'number' && SETTING.winddir!.widget).toBe('compass');
    expect(parseValue(SETTING.wind!, 'custom')).toBe('custom');
    expect(parseValue(SETTING.windviz!, '1')).toBe(true);
    expect(parseValue(SETTING.windviz!, '')).toBe(true);
  });

  it('parses and validates URL values', () => {
    expect(parseValue(SETTING.debug!, '')).toBe(true);
    expect(parseValue(SETTING.camflip!, '0')).toBe(false);
    expect(parseValue(SETTING.camflip!, 'maybe')).toBe(undefined);
    expect(parseValue(SETTING.camfov!, '500')).toBe(150);
    expect(parseValue(SETTING.camfov!, 'abc')).toBe(undefined);
    expect(parseValue(SETTING.fillers!, 'off')).toBe(0);
    expect(parseValue(SETTING.clay!, '1')).toBe('on');
    expect(parseValue(SETTING.clay!, '')).toBe('on');
    expect(parseValue(SETTING.clay!, 'skin')).toBe('skin');
    expect(parseValue(SETTING.tier!, 'ultra')).toBe(undefined);
    expect(parseValue(SETTING.head!, '../x')).toBe(undefined);
    expect(parseValue(SETTING.head!, 'head-owyn-a3')).toBe('head-owyn-a3');
  });
});

describe('settings store', () => {
  it('URL > saved > default', () => {
    const storage = mem({ [STORAGE_KEY]: JSON.stringify({ v: 1, values: { hangover: 900, captions: true } }) });
    expect(new Settings({ storage }).num('hangover')).toBe(900);
    const s = new Settings({ search: '?hangover=500', storage });
    expect(s.num('hangover')).toBe(500);
    expect(s.source('hangover')).toBe('url');
    expect(s.bool('captions')).toBe(true);
    expect(s.source('captions')).toBe('saved');
    expect(s.num('extend')).toBe(null);
    expect(s.source('extend')).toBe('default');
    expect(s.str('mode')).toBe('handsfree');
  });

  it('ignores invalid URL and saved values', () => {
    const storage = mem({ [STORAGE_KEY]: JSON.stringify({ v: 1, values: { tier: 'ultra', volume: 'loud', nope: 1, camfov: 999 } }) });
    const s = new Settings({ search: '?tier=x&camfov=y', storage });
    expect(s.str('tier')).toBe('auto');
    expect(s.num('volume')).toBe(1);
    expect(s.num('camfov')).toBe(150);
  });

  it('drops data from another version, migrates the old key', () => {
    expect(new Settings({ storage: mem({ [STORAGE_KEY]: JSON.stringify({ v: 99, values: { captions: true } }) }) }).bool('captions')).toBe(false);
    const legacy = new Settings({ storage: mem({ 'owyn.settings': JSON.stringify({ captions: true, mode: 'ptt', volume: 0.5 }) }) });
    expect([legacy.bool('captions'), legacy.str('mode'), legacy.num('volume')]).toEqual([true, 'ptt', 0.5]);
  });

  it('persists, notifies, tracks reload-only changes, resets', () => {
    const storage = mem();
    const s = new Settings({ storage });
    const seen: unknown[] = [];
    s.on('lead', (v) => seen.push(v));
    s.set('lead', 120);
    s.set('tier', 'low');
    expect(seen).toEqual([120]);
    expect([...s.pending]).toEqual(['tier']);
    const again = new Settings({ storage });
    expect(again.num('lead')).toBe(120);
    expect(again.str('tier')).toBe('low');
    again.resetGroup('voice');
    expect(again.num('lead')).toBe(null);
    expect(again.str('tier')).toBe('low');
    again.resetAll();
    expect(JSON.parse(storage.m.get(STORAGE_KEY)!).values).toEqual({});
  });

  it('a setting saved as its default is not stored', () => {
    const storage = mem();
    const s = new Settings({ storage });
    s.set('captions', true);
    s.set('captions', false);
    expect(JSON.parse(storage.m.get(STORAGE_KEY)!).values).toEqual({});
  });

  it('debug-only settings need ?debug=1 or Advanced', () => {
    const storage = mem();
    expect(new Settings({ search: '?lipGain=2', storage }).num('lipGain')).toBe(null);
    expect(new Settings({ search: '?lipGain=2&debug=1', storage }).num('lipGain')).toBe(2);
    const s = new Settings({ search: '?lipGain=2', storage });
    s.setAdvanced(true);
    expect(s.num('lipGain')).toBe(2);
    expect(new Settings({ search: '?lipGain=2', storage }).unlocked).toBe(true);
  });

  it('the View group is public and live, and ?head= works in production builds too', () => {
    for (const k of ['orbit', 'spin', 'head']) {
      expect(SETTING[k]!.group).toBe('view');
      expect(SETTING[k]!.public).toBe(true);
      expect(SETTING[k]!.apply).toBe('live');
    }
    expect(new Settings({ search: '?head=head-owyn-a9', storage: null }).str('head')).toBe('head-owyn-a9');
    expect(new Settings({ search: '?head=head-owyn-a9.glb', storage: null }).str('head')).toBe('head-owyn-a9');
    expect(new Settings({ search: '?head=../x', storage: null }).str('head')).toBe('head');
    expect(new Settings({ search: '?orbit=1&spin=500', storage: null }).bool('orbit')).toBe(true);
    expect(new Settings({ search: '?spin=500', storage: null }).num('spin')).toBe(180);
    expect(new Settings({ storage: null }).num('spin')).toBe(0);
  });

  it('builds effective params and share URLs', () => {
    const storage = mem({ [STORAGE_KEY]: JSON.stringify({ v: 1, values: { camfov: 70, camflip: false, attract: true } }) });
    const s = new Settings({ search: '?camera=1&camx=0.1&clay=1', storage });
    const p = s.params();
    expect(p.get('camera')).toBe('1');
    expect(p.get('camx')).toBe('0.1');
    expect(p.get('camfov')).toBe('70');
    expect(p.get('camflip')).toBe('0');
    expect(p.get('clay')).toBe('1');
    expect(p.has('camy')).toBe(false);
    const u = new URL(s.shareUrl('https://owyn.ai/?old=1', { kiosk: '1' }));
    expect(u.searchParams.get('old')).toBe(null);
    expect(u.searchParams.get('attract')).toBe('1');
    expect(u.searchParams.get('kiosk')).toBe('1');
    // round trip: the share URL alone reproduces the settings
    const t = new Settings({ search: u.search, storage: null });
    for (const k of ['camera', 'camx', 'camfov', 'camflip', 'attract', 'clay']) expect(t.get(k), k).toEqual(s.get(k));
  });
});

describe('settings doc', () => {
  it('docs/architecture/settings.md is up to date (npx tsx scripts/settings-doc.ts)', async () => {
    const { readFileSync } = await import('node:fs');
    const { settingsMarkdown } = await import('./doc');
    expect(readFileSync(new URL('../../docs/architecture/settings.md', import.meta.url), 'utf8')).toBe(settingsMarkdown());
  });
});

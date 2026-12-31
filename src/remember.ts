// The name a visitor asked to be remembered by: this browser's storage only, with the day it was given, for 12 months.
// Nothing about their face, voice or device is kept. Never used on the kiosk (App.ts). Every call survives blocked storage.
import { cleanName } from '../shared/remember';

export const REMEMBER_KEY = 'owyn:me';

export type Remembered = { name: string; since: string };

function store(): Storage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

/** storage can be written: otherwise don't offer to remember */
export function canRemember(): boolean {
  try {
    const s = store()!;
    s.setItem(`${REMEMBER_KEY}:probe`, '1');
    s.removeItem(`${REMEMBER_KEY}:probe`);
    return true;
  } catch {
    return false;
  }
}

export function forget(): void {
  try {
    store()?.removeItem(REMEMBER_KEY);
  } catch {
    // blocked storage holds nothing
  }
}

export function remember(raw: string, now = new Date()): Remembered | null {
  const name = cleanName(raw);
  if (!name) return null;
  const me = { name, since: now.toISOString().slice(0, 10) };
  try {
    store()!.setItem(REMEMBER_KEY, JSON.stringify({ v: 1, ...me }));
    return me;
  } catch {
    return null;
  }
}

/** what is kept, or null; a lapsed or unreadable entry is removed */
export function remembered(now = new Date()): Remembered | null {
  let raw: string | null = null;
  try {
    raw = store()?.getItem(REMEMBER_KEY) ?? null;
    if (raw === null) return null;
    const me = JSON.parse(raw) as { v?: unknown; name?: unknown; since?: unknown };
    const name = cleanName(me.name);
    const until = new Date(String(me.since));
    until.setUTCFullYear(until.getUTCFullYear() + 1);
    if (me.v === 1 && name && now < until) return { name, since: String(me.since) };
  } catch {
    // unreadable: removed below
  }
  if (raw !== null) forget();
  return null;
}

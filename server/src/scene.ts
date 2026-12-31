// What Owyn is wearing and the room he appears in, as the client reports it (the `scene` message: ids only), turned into a
// few prompt lines from a replaceable file beside the persona (docs/architecture/session-protocol.md#outfit-and-scene).
// The ids only pick sections of that file: nothing the client sends reaches the prompt.

export type SceneIds = { outfit?: string; scene?: string; jokes?: boolean; drunk?: boolean; hair?: number; beard?: number; style?: string };
export type SceneNotes = { drunk: string; drunkNow: string; jokes: string; general: string; outfit: Map<string, string>; scene: Map<string, string> };

import { BEARD_STEPS, clampLevel, HAIR_STEPS, type Steps } from '../../shared/looks.ts';

const ID = /^[a-z0-9_-]{1,40}$/i;

/** the ids of a `scene` message; anything that isn't one is dropped */
export function sceneIds(m: { outfit?: unknown; scene?: unknown; jokes?: unknown; drunk?: unknown; hair?: unknown; beard?: unknown; style?: unknown }): SceneIds {
  const id = (v: unknown) => (typeof v === 'string' && ID.test(v) ? v.toLowerCase() : undefined);
  const level = (v: unknown, s: Steps) => (typeof v === 'number' && Number.isFinite(v) ? clampLevel(s, v) : 0);
  const hair = level(m.hair, HAIR_STEPS), beard = level(m.beard, BEARD_STEPS);
  const style = id(m.style);
  return { ...(style ? { style } : {}), ...(hair ? { hair } : {}), ...(beard ? { beard } : {}), outfit: id(m.outfit), scene: id(m.scene), ...(m.jokes === true ? { jokes: true } : {}), ...(m.drunk === true ? { drunk: true } : {}) };
}

/** `## jokes` (how to mark a joke, while the page wants honks), `## drunk` (the looser delivery, in drunk mode), `## drunk reminder` (repeated right before the visitor's words), `## general`, `## outfit: id, id` and `## scene: id, id`; text before the first `##` and other sections are ignored */
export function parseSceneNotes(markdown: string): SceneNotes {
  const notes: SceneNotes = { drunk: '', drunkNow: '', jokes: '', general: '', outfit: new Map(), scene: new Map() };
  for (const section of markdown.split(/^## +/m).slice(1)) {
    const end = section.indexOf('\n');
    const head = (end < 0 ? section : section.slice(0, end)).trim();
    const text = end < 0 ? '' : section.slice(end).trim();
    if (head === 'general') notes.general = text;
    if (head === 'jokes') notes.jokes = text;
    if (head === 'drunk') notes.drunk = text;
    if (head === 'drunk reminder') notes.drunkNow = text;
    const m = /^(outfit|scene):\s*(.+)$/.exec(head);
    if (m) for (const id of m[2]!.split(',')) notes[m[1] as 'outfit' | 'scene'].set(id.trim().toLowerCase(), text);
  }
  return notes;
}

/** the system-prompt lines for the current outfit and scene; '' when the file has none for them */
export function sceneNote(notes: SceneNotes, ids: SceneIds): string {
  const lines = [ids.outfit && notes.outfit.get(ids.outfit), ids.scene && notes.scene.get(ids.scene)].filter(Boolean);
  return lines.length ? `# What you're wearing and where you are\n\n${[notes.general, ...lines].filter(Boolean).join('\n\n')}` : '';
}

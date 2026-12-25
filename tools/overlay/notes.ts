// Owyn's notes from the overlay player, as the text of a bead. Pure.
import { MEASURE_NAMES, type Measure } from './measure.ts';

export type Note = {
  id: string;
  /** seconds in the clip */
  t: number;
  clip: string;
  head: string;
  mode: string;
  text: string;
  word?: string;
  phone?: string;
  /** mm over rest around that moment */
  gaps?: Array<{ measure: Measure; his: number; ours: number }>;
};
export type NoteFile = { kind: 'overlay-notes'; notes: Note[] };

const one = (s: string) => s.replace(/\s+/g, ' ').trim();
/** drops anything that isn't a note of the expected shape */
export function parseNotes(x: unknown): Note[] {
  const f = x as Partial<NoteFile> | null;
  if (f?.kind !== 'overlay-notes' || !Array.isArray(f.notes)) return [];
  return f.notes.filter((n) => n && /^[\w-]{4,64}$/.test(n.id) && Number.isFinite(n.t) && [n.clip, n.head, n.mode].every((s) => /^[\w.-]+$/.test(s)) && typeof n.text === 'string' && n.text.trim())
    .map((n) => ({ ...n, text: one(n.text) }));
}

export const clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;

export function beadOf(notes: Note[]): { title: string; description: string } {
  const by = [...notes].sort((a, b) => a.clip.localeCompare(b.clip) || a.t - b.t);
  const heads = [...new Set(by.map((n) => n.head))].join(', ');
  const lines = by.map((n) => {
    const where = [n.word && `"${one(n.word)}"`, n.phone && `sound ${one(n.phone)}`].filter(Boolean).join(', ');
    const gaps = (n.gaps ?? []).filter((g) => g.measure in MEASURE_NAMES).map((g) => `${MEASURE_NAMES[g.measure]} ${Number(g.ours).toFixed(1)} mm (Owyn ${Number(g.his).toFixed(1)})`).join('; ');
    return `- ${n.clip} ${clock(n.t)}, ${n.head}, ${n.mode}${where ? ` (${where})` : ''}: ${n.text}${gaps ? `\n  Measured there: ${gaps}` : ''}`;
  });
  return {
    title: `Owyn's notes on the video overlay: ${by.length} on ${heads}`,
    description: `From the overlay player (docs/architecture/lipsync-spec.md 5.3). Times are in the clip; mm are movement from rest.\n\n${lines.join('\n')}\n\nDone when each note is fixed or answered and the gap report (tools/overlay/run.ts) shows it.`,
  };
}

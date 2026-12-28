// Voice commands matched on the final transcript (server-side, so they never reach the LLM). Phrases are config
// (UI_REVEAL_PHRASES / UI_HIDE_PHRASES); matching ignores case, punctuation, filler words and a leading "Owyn".
import registry from '../config/commands.json' with { type: 'json' };
import type { UiCommand } from './protocol';

const phrasesOf = (id: string) => registry.commands.find((c) => c.id === id)!.phrases;
export const DEFAULT_REVEAL_PHRASES = phrasesOf('controls_show');
export const DEFAULT_HIDE_PHRASES = phrasesOf('controls_hide');

const FILLER = new Set(['please', 'ok', 'okay', 'hey', 'um', 'uh', 'now', 'owyn', 'owen', 'oh', 'when']);

/** Lowercase words without punctuation or filler. */
export function normalizePhrase(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w && !FILLER.has(w))
    .join(' ');
}

/**
 * The command a transcript asks for, or null. The transcript must be the phrase plus filler, optionally after up to
 * two other words (Whisper often hears "Owyn" as "how in" or "oh when").
 */
export function matchCommand(
  transcript: string,
  phrases: { reveal: string[]; hide: string[] } = { reveal: DEFAULT_REVEAL_PHRASES, hide: DEFAULT_HIDE_PHRASES },
): Extract<UiCommand, 'reveal' | 'hide'> | null {
  const t = normalizePhrase(transcript);
  if (!t) return null;
  const words = t.split(' ');
  const hit = (list: string[]) =>
    list.some((p) => {
      const q = normalizePhrase(p);
      const n = q.split(' ').length;
      return words.length - n <= 2 && words.slice(-n).join(' ') === q;
    });
  if (hit(phrases.reveal)) return 'reveal';
  if (hit(phrases.hide)) return 'hide';
  return null;
}

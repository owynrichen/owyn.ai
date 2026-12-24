// Conservative post-correction of the name at the start of an utterance: streaming STT (Flux) often mishears an
// opening "Hey Owyn" ("payout", "Hey, Owen.", "Hi, Arwin."), and Owyn's name is what visitors say most. Only the
// opening words are touched, and only in a vocative shape: [greeting][,] <mishearing> followed by punctuation or the
// end, or a known blend of greeting + name as the first word. Measured with scripts/stt-names.ts
// (docs/architecture/latency.md).

const GREETING = '(?:hey|hi|hello|hiya|yo|ok|okay|oh)';
// heard instead of "Owyn" right after a greeting (a vocative there is almost always Owyn)
const AFTER_GREETING = '(?:owen|owan|owin|owyn|owain|awen|arwin|ahyn|ahwin|o\\.? ?win|oh,? win|oin|owned|own|alan|erin|irwin|aron|ewan|euan)';
// heard instead of "Owyn" with no greeting: only names that are close to it
const ALONE = '(?:owen|owan|owin|owain|awen|o\\.? ?win|oh,? win|oin|ewan|euan)';
// greeting + name heard as one word
const BLENDS: Record<string, string> = { payout: 'Hey Owyn', payroll: 'Hey Owyn', heyo: 'Hey Owyn', heyowen: 'Hey Owyn', hawyn: 'Hey Owyn', hayawan: 'Hi Owyn', paiawan: 'Hi Owyn', hiyao: 'Hi Owyn', hyoin: 'Hi Owyn', hiowen: 'Hi Owyn' };

const END = '(?=[,.!?;:]|$)';
const greeted = new RegExp(`^(${GREETING})([,.!]?\\s+)${AFTER_GREETING}${END}`, 'i');
const alone = new RegExp(`^${ALONE}${END}`, 'i');
const blend = new RegExp(`^(${Object.keys(BLENDS).join('|')})${END}`, 'i');

export function fixName(text: string): { text: string; fixed: boolean } {
  const t = text.trim();
  let out = t.replace(greeted, (_m, g: string) => `${g[0]!.toUpperCase()}${g.slice(1).toLowerCase()} Owyn`);
  if (out === t) out = t.replace(alone, 'Owyn');
  if (out === t) out = t.replace(blend, (m) => BLENDS[m.toLowerCase()]!);
  return out === t ? { text, fixed: false } : { text: out, fixed: true };
}

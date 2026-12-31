// "Remember me" (docs/architecture/client.md): the only thing kept is the name a visitor gives, in their own browser. The
// server matches the request and checks the name; the page stores it. Whole utterances only, so talk about remembering is talk.
export const MAX_NAME_CHARS = 40;

/** words that show "I'm ..." wasn't followed by a name ("remember me, I'm going to bed") */
const NOT_NAMES = new Set('a an and are at back be because been but by fine for from going gonna good here how i in is it just me my not of on one or person so still that the there this tired to very was what when where who why with you your'.split(' '));

/** A name as it may be kept and said: up to three words of letters, or null. */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/’/g, "'").replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '');
  if (name.length > MAX_NAME_CHARS || !/^\p{L}[\p{L}\p{M}'-]*\.?( \p{L}[\p{L}\p{M}'-]*\.?){0,2}$/u.test(name)) return null;
  if (name.toLowerCase().split(' ').some((w) => NOT_NAMES.has(w.replace(/\.$/, '')))) return null;
  return name.replace(/(^|[ -])\p{Ll}/gu, (c) => c.toUpperCase());
}

/** `remember` with a null name: asked to, without a name we can use */
export type MemoryRequest = { remember: string | null } | { forget: true };

const LEAD = String.raw`(?:(?:hi|hey|hello|so|and|ok|okay|please|owyn|can you|could you|will you)\b[,.!]? *)*`;
const IM = String.raw`(?:i ?'?m|i am|my name is|my name's|it'?s|this is|call me)`;
const END = String.raw`(?:,? please)?[.!?]*`;
const rx = (body: string) => new RegExp(`^${LEAD}${body}${END}$`, 'i');
const NAMED = [
  rx(String.raw`remember me\b[,.!?;:]? *(?:${IM}|as) +(.+?)`),
  rx(String.raw`remember (?:that )?my name(?: is|'s|[,:]) *(?:${IM} +)?(.+?)`),
  rx(String.raw`${IM} +(.+?)[,.!;:]? +(?:please )?remember me`),
];
const BARE = rx(String.raw`remember (?:me|my name)`);
const FORGET = rx(String.raw`forget (?:me|my name|about me)(?: now)?`);

export function matchMemory(text: string): MemoryRequest | null {
  const t = text.replace(/’/g, "'").replace(/\s+/g, ' ').trim();
  if (t.length > 120) return null;
  if (FORGET.test(t)) return { forget: true };
  for (const r of NAMED) {
    const m = r.exec(t);
    if (m) return { remember: cleanName(m[1]!.replace(/,? please[.!?]*$/i, '')) };
  }
  return BARE.test(t) ? { remember: null } : null;
}

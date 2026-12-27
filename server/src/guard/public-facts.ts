// Llama Guard reads some published persona facts as private data (S7): "tail number N563VW ... based out of
// Renton". An S7-only hit is re-checked with those facts masked (docs/architecture/security.md).
import { readFileSync } from 'node:fs';

export type PublicFact = { value: string; as: string };

/** A missing or broken file means no masking, so S7 hits stay blocked. */
export function loadPublicFacts(file: string | URL = new URL('../../../config/public-facts.json', import.meta.url)): PublicFact[] {
  try {
    const facts = (JSON.parse(readFileSync(file, 'utf8')) as { facts: PublicFact[] }).facts;
    return facts.filter((f) => /^[a-z0-9]{4,}$/i.test(f.value) && typeof f.as === 'string');
  } catch (e) {
    console.warn(`public facts not loaded: ${(e as Error).message}`);
    return [];
  }
}

const DIGIT_WORD = '(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)';
/** things that are never re-checked, whatever else the sentence says */
const SENSITIVE: RegExp[] = [
  /\S@\S|\b\w+ at \w+ dot (?:com|net|org)\b/i,
  /\d(?:[\s().-]{0,2}\d){6,}/,
  new RegExp(`\\b${DIGIT_WORD}(?:[\\s,-]+${DIGIT_WORD}){6,}\\b`, 'i'),
  /\b\d{1,6}\s+(?:[a-z0-9'.]+\s+){0,3}(?:street|st|avenue|ave|road|rd|drive|dr|lane|ln|boulevard|blvd|court|ct|way|place|terrace|circle|parkway|highway|hwy)\b/i,
  /\b(?:address(?:es)?|(?:phone|cell|e-?mail|password|passcode|pin|code|passport|bank|account|school|daughter|son|kid)s?|social security|ssn|child(?:ren)?|lives? (?:at|on))\b/i,
];

/** `text` with every public fact replaced, or null if it has none or also carries something sensitive. */
export function maskPublicFacts(text: string, facts: PublicFact[]): string | null {
  let masked = text;
  for (const f of facts) masked = masked.replace(new RegExp(`\\b${[...f.value].join('[\\s-]?')}\\b`, 'gi'), () => f.as);
  return masked === text || SENSITIVE.some((re) => re.test(masked)) ? null : masked;
}

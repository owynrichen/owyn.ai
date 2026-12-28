// Which whole utterances ask Owyn to look (docs/architecture/vision-spec.md, section 2). A closed list, so the visitor's
// own words never reach the describing model: it learns only whether short text may be read. "Do you see what I mean?"
// is an ordinary turn. "Look at me" is not here: it asks for eye contact (config/commands.json).
import { normalizePhrase } from '../../../shared/commands.ts';

const LOOK = [
  'what do you see', 'what can you see', 'what are you seeing', 'what are you looking at', 'tell me what you see', 'describe what you see', 'say what you see',
  'can you see me', 'can you see us', 'can you see anything', 'can you see this', 'can you see what im holding', 'do you see me', 'do you see us', 'do you see this',
  'who is here', 'whos here', 'who is there', 'whos there', 'who do you see', 'who can you see', 'how many people are here', 'how many people do you see', 'how many people can you see', 'how many of us are there',
  'what am i wearing', 'what are we wearing', 'what am i holding', 'what are we holding', 'what am i doing', 'what are we doing', 'what is this', 'whats this', 'what do i have in my hand', 'what is in my hand', 'whats in my hand',
  'take a look', 'take a look at this', 'take a look at me', 'take a look at us', 'have a look', 'have a look at this', 'look at this', 'look at us', 'look at what im holding',
  'take a picture', 'take a picture of me', 'take a picture of us', 'describe me', 'describe us', 'describe the room', 'describe this', 'what does the room look like', 'what does it look like here',
];
const READ = [
  'what does this say', 'what does it say', 'what does this sign say', 'what does the sign say', 'what does my sign say', 'what does my shirt say', 'what does my t shirt say',
  'read this', 'read this sign', 'read the sign', 'read my sign', 'read my shirt', 'can you read this', 'can you read this sign', 'can you read the sign', 'can you read my sign', 'can you read my shirt',
];
const norm = (t: string) => normalizePhrase(t.replace(/(\w)['’](\w)/g, '$1$2'));
const look = new Set(LOOK.map(norm));
const read = new Set(READ.map(norm));
const LEAD = /^(?:(?:so|well|and|hi|hello|alright|right|then|can you|could you|will you|tell me|just) )+/;
const TAIL = /(?: (?:here|there|right|then|today|for me|over here|in here|in front of you|thanks|thank you|buddy|man))+$/;

/** null = an ordinary turn; `readText` = the visitor asked what something says */
export function lookRequest(text: string): { readText: boolean } | null {
  const t = norm(text);
  for (const x of new Set([t, t.replace(LEAD, ''), t.replace(TAIL, ''), t.replace(LEAD, '').replace(TAIL, '')])) {
    if (read.has(x)) return { readText: true };
    if (look.has(x)) return { readText: false };
  }
  return null;
}

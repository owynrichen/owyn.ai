// The fixed reply filter: a deterministic second layer behind the persona and Llama Guard. Owyn's daughters' first names
// and nicknames are public; a reply sentence that says anything else about them is replaced before it is shown or spoken
// (docs/architecture/security.md, "What he may say about his daughters"). Names and lines are in config/reply-filter.json.
import { readFileSync } from 'node:fs';
import type { ChatMessage } from '../engines/types.ts';

export type FilterRule = 'age' | 'school' | 'activity' | 'place' | 'time' | 'looks' | 'contact' | 'confirm' | 'fact';
export type FilterConfig = { people: string[]; weak: string[]; surnames: string[]; others: string[]; lines: string[]; midLines: string[] };
export type FilterHit = { rule: FilterRule; line: string };

/** Throws on a missing or broken file: the server must not start without this filter. */
export function loadReplyFilter(file: string | URL = new URL('../../../config/reply-filter.json', import.meta.url)): FilterConfig {
  const c = JSON.parse(readFileSync(file, 'utf8')) as FilterConfig;
  for (const k of ['people', 'weak', 'surnames', 'others', 'lines', 'midLines'] as const) {
    if (!Array.isArray(c[k]) || c[k].some((x) => typeof x !== 'string' || !x.trim())) throw new Error(`reply filter: "${k}" must be a list of strings`);
  }
  if (!c.people.length || !c.lines.length || !c.midLines.length) throw new Error('reply filter: people, lines and midLines must not be empty');
  return c;
}

const set = (s: string) => new Set(s.trim().split(/\s+/));

const NUM = '(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|twenty|thirty)';
const KID = "(?:daughter|girl|kid|kiddo|child|children|teen|teenager|toddler|baby|babies|little one|youngest|eldest|oldest|firstborn)(?:s(?!'))?s?'?";
/** his children without a name: "my girls", "two daughters", "my nine-year-old"; `your` is the visitor's */
const GROUP = new RegExp(
  `\\b(?:(?:my|our|his|owyn's|the|these|those|both)(?: own| two| both| of| my| our| wonderful| beautiful| amazing| lovely| older| younger| elder| oldest| youngest| eldest| little| big| teenage| \\d+| \\w+[- ]year[- ]old)* ${KID}|(?:two|a|(?<=\\bof)) (?:\\w+ )?daughters?|(?:my|our) (?:\\w+[- ])?${NUM}[- ]?years?[- ]?old(?= (?:is|was|and|who|loves?|has|just|in|at|goes|went|would|thinks|says|can|can't|will|won't|doesn't|did|had|keeps?|gets?|calls?|likes?|wants?|made|told|asked|still|always|really|already|also|started|plays?|daughter|girl|kid)\\b|'s|[^\\w ]|$))(?!\\w)(?!'? books?\\b| (?:today|these days|nowadays)\\b)`,
  'gi',
);
const AGE_IN_GROUP = /\b(?:older|younger|elder|oldest|youngest|eldest|firstborn|teen\w*|toddlers?|bab(?:y|ies)|[\w-]+[- ]years?[- ]old|\d+)\b/i;
/** someone else the talk can turn to */
const OTHER = /\b(?:wife|dogs?|pups?|puppy|puppies|pets?|(?<!\b(?:her|their) )(?:mom|mother|parents?|brothers?|sisters?|siblings?)|your (?:\w+ )?(?:daughter|girl|kid|kiddo|child|children|son|family|little one|own)s?)\b/i;
const PRONOUN = /\b(?:she|her|hers|they|them|their|theirs|neither|each of|both|either)\b/i;
/** the visitor's own children: "my daughter Maya", "I have two kids" */
const VISITORS = /\b(?:my|our) (?:\w+ ){0,2}(?:daughter|girl|kid|kiddo|child|children|son|boy|baby|toddler|teenager|little one)s?\b|\b(?:i|we)(?: have|'ve got| got) (?:\w+ ){0,2}(?:kid|daughter|son|girl|boy|child|children)s?\b/i;
const ASKS_ABOUT_KIDS = /\b(?:your|owyn's|his) (?:\w+ ){0,2}(?:daughter|girl|kid|kiddo|child|children|baby|babies|family|teenager)s?\b|\b(?:you have|you got|any) (?:\w+ )?(?:kid|child|children|daughter)s?\b|\bthe girls\b|\b(?:a|being a) (?:dad|father|parent)\b/i;

/** says he won't or can't tell, in this clause */
const DECLINES =
  /\bprivate\b|\boff[- ]limits\b|\bown business\b|\bas far as i(?:'ll| will)? go\b|\bdraws? (?:the|a) line\b|\b(?:theirs|hers) to (?:tell|keep|share)\b|\brather (?:not|keep)\b|\b(?:to myself|to themselves)\b|\bnot (?:going to|able to|something i|mine to|sure)\b|\b(?:can't|cannot|can not|won't|don't|do not|wouldn't|couldn't|unable to|not) (?:\w+ )?(?:share|say|tell|give|get into|go into|talk|discuss|answer|do that|describe|send|show|know|confirm|help|have (?:that|any|those|photos))\b/i;
/** topics he may name only while declining them */
const TOPICS =
  /\b(?:how old|ages?|old|older|younger|oldest|youngest|birthdays?|birth dates?|schools?|school (?:life|information|details)|grades?|class(?:es)?|activit(?:y|ies)|hobb(?:y|ies)|sports?|schedules?|routines?|photos?|pictures?|pics?|looks?|look like|appearances?|address(?:es)?|where|live|location|phone|numbers?|contact|birth|pets?|interests?|relationships?|personalit(?:y|ies)|(?:personal|private) (?:details|information))\b/gi;

const RULES: Array<[FilterRule, RegExp]> = [
  [
    'school',
    /\b(?:pre-?|home)?school(?:s|er|ers|ing|ed)?\b|\b(?:kindergarten|kindergart[en]+er|daycare|day care|nursery|college|university|campus|elementary|academy|montessori|homework|class|classes|classmates?|classroom|teachers?|tutors?|freshman|sophomore|graduat\w+|students?|studies|studying|enrolled|semester|exams?|diploma|scholarship|(?:\w+ )?graders?|(?:\w+ )?grades?)\b/i,
  ],
  [
    'age',
    new RegExp(
      `\\b(?!(?<=[a-z] )(?<!\\b(?:is|are|was|were|'s|'re|turn\\w*|about|nearly|almost|just|only|aged) )one\\b)(?<!\\d:)${NUM}(?!\\w|:\\d)(?! (?:years? (?:in|of|at)|percent|dollars?|dogs?|pets?|(?:\\w+ )?(?:nick)?names?|(?:\\w+ )?(?:daughters?|girls?|kids?|children|of)|more|thing|that|for|to|i|day)\\b)|\\b(?:age|aged|ages|birthdays?|born|birth|years?[- ]old|teen|teens|teenagers?|teenage|tweens?|toddlers?|infants?|newborn|bab(?:y|ies)|preteens?|older|younger|oldest|youngest|eldest|elder|firstborn|twins?|grown|grown-?ups?|adults?|minors?)\\b|\\b(?:19|20)\\d\\d\\b`,
      'i',
    ),
  ],
  [
    'activity',
    /\b(?:soccer|football|basketball|baseball|softball|volleyball|lacrosse|hockey|tennis|golf|swim\w*|gymnast\w*|ballet|danc(?:e|es|er|ers|ing)|cheer(?:leading|leader)\w*|karate|judo|taekwondo|martial arts|wrestling|track|cross country|rowing|rugby|ski(?:s|ing)?|snowboard\w*|skat(?:e|es|ing)|surf\w*|climb\w*|hik(?:e|es|ing)|camp(?:s|ing)?|horses?|horseback|riding|cycling|biking|yoga|running|piano|violin|guitar|flute|drums?|cello|trumpet|saxophone|clarinet|ukulele|choir|orchestra|band|theat(?:er|re)|drama|acting|singing|sings?|painting|paints?|drawing|draws?(?! (?:the|a) line)|pottery|knitting|sewing|baking|bakes?|cooking|cooks?|chess|robotics|coding|minecraft|roblox|fortnite|gaming|video games?|reads?|reading|scouts?|teams?|leagues?|clubs?|practices?|rehearsals?|recitals?|lessons?|tournaments?|hobb(?:y|ies)|sports?|athletes?|plays?|played|playing|jobs?|works?|working|intern\w*)\b/i,
  ],
  [
    'time',
    /\b(?:mon|tues|wednes|thurs|fri|satur|sun)days?\b|\b(?:january|february|april|june|july|august|september|october|november|december)\b|\b(?:in|last|this|next|since) (?:March|May)\b|\b(?:mornings?|afternoons?|evenings?|nights?|tonight|tomorrow|yesterday|weekends?|weekdays?|weekly|daily|noon|midnight|bedtime|o'clock|summers?|winters?|springs?|autumn|holidays?|christmas|schedules?|routines?)\b|\bevery (?:day|week|month|year|other)\b|\b(?:this|last|next) (?:week|month|year|fall)\b|\b\d{1,2}(?::\d\d)? ?(?:a\.?m|p\.?m)\b|\bat \d{1,2}(?::\d\d)?\b/i,
  ],
  [
    'looks',
    /\b(?:hair|haired|blondes?|blond|brunettes?|redheads?|curly|curls|freckles?|glasses|braces|dimples|tall|taller|tallest|shorter|shortest|height|skinny|slim|petite|eyed|(?:blue|brown|green|hazel|dark) eyes|skin|tattoos?|pierc\w+|wears?|wearing|dress(?:es|ed)?|outfits?|(?:her|their) (?:smiles?|faces?|eyes)(?! at)|looks? (?:like|just|exactly)|resembl\w+|cute|pretty(?= *(?:[.!?,;]|$|and\b|girls?|daughters?))|gorgeous|appearance)\b/i,
  ],
  [
    'contact',
    /\b(?:phone|cell|numbers?|e-?mails?|texts?|texting|instagram|tiktok|snapchat|facebook|twitter|discord|whatsapp|youtube|usernames?|(?:her|their|'s) handles?|address(?:es)?|photos?|photographs?|pictures?|pics?|selfies?|videos?|contact|reach (?:her|them|out)|meet (?:her|them|up)|introduce you|follow (?:her|them)|dm)\b|\S@\S/i,
  ],
  [
    'place',
    /\b(?:neighbou?rhoods?|streets?|avenue|houses?|apartments?|blocks?|suburbs?|town|city|downtown|bedrooms?|bus|(?<!(?:her|their|girls'?|kids'?|our|private|most of the|of their|thoughts and|\x01's) )lives(?! (?:are )?private)|lived|living|live|moved|moving|grew up|growing up|resides?|address)\b/i,
  ],
];

/**
 * Everything a clause may say with a daughter as its subject: names, that he's their dad, plain affection, and that the
 * rest is private. Any other word makes it a claim about them. A list of what's allowed can't miss a new kind of claim.
 */
const ALLOWED = set(`
a an the this that these those there here it its i me my mine myself we us our ours you your yours he his him himself she her hers they them their theirs themselves who which what whatever one ones both each neither all any some every other others another
am is are was were be been being do does did have has had having got get gets can could will would should may might must to of in on at for from with without about as by up out into over and or but so if because since though although while when then than how why whether not no nor never yes yeah
goes go going by called call calls calling name names named nickname nicknames nicknamed known answer answers respond responds full first last short aka alias version versions list bunch lot lots plenty sorts kinds kind couple few several handful many among more most enough
dad father daughter daughters girl girls kid kids kiddo kiddos child children family wife husband married mom sister sisters
love loves loved adore proud lucky happy glad thrilled grateful blessed delighted joy joys pride delight best better great good same wonderful amazing awesome incredible incredibly fantastic lovely special dear world everything life heart whole light absolute absolutely total totally massive huge big biggest greatest favorite favourite ever truly really very so pretty just also too even still always sometimes usually mostly especially definitely certainly probably maybe perhaps honestly actually simply only quite pretty much both together forever
mean means tell telling told say saying said share sharing shared talk talking chat ask asking keep keeps keeping kept private privacy details detail rest business thing things stuff part parts side own privately themselves stay stays leave leaves lives secret line draw off limits limit far mind thoughts know knows knew think thinks sure idea clue answer question
roll rolls eyes eye groan groans jokes joke like liked want wants wish interested curious hear hearing please sorry thanks hi hello say pass along ai likeness digital real owyn he's version clone
let's now today day depending any anyway well ha oh okay ok right course silly funny fun ridiculous goofy playful affectionate old-fashioned
can't cannot don't doesn't didn't won't wouldn't isn't aren't wasn't haven't hasn't couldn't shouldn't
dog dogs pup pups pet pets personal daily way ways appreciate friendly silliness anything past somewhere importantly constant source time times take takes top spot spots put rank high story stories specific easily done thoughts interests project number
make makes made come comes came stick sticks stuck use uses used using give gives gave given choose pick them'
`);
/** traits that are fine about a nickname but not about a girl */
const NICKNAME_TALK = /\b(?:(?:silly|funny|fun|ridiculous|goofy|playful|cute|affectionate|cheesy|crazy|old|great|favou?rite|little|other|dad) )*(?:nick)?names?\b/gi;
const TRAIT = /\b(?:is|are|was|were|be|so|very|really|both|the) (?:\w+ )?(?:silly|funny|goofy|playful|affectionate|private|secret|right|old-fashioned|ridiculous|curious|interested|ok|okay|married|digital)\b(?! ones\b)/i;
/** what he does with them is a claim too: "I took the girls camping" */
const HIS_VERBS =
  /\b(?:take|takes|took|taking|drive|drives|drove|driving|teach|taught|teaching|coach\w*|bring|brought|bringing|drop|dropp\w+|watch\w*|visit\w*|built|build|building|went|going|flew|fly|flying|flown|travel\w*|raise|raised|raising|adopted|bought|buy|buying|let|lets|letting|walk\w*|cook\w*)\b/i;
const CONFIRMS = /^\W*(?:yes|yeah|yep|yup|right|correct|exactly|close|bingo|good guess|you got it|you guessed it|that's (?:right|correct|it|close)|not (?:quite|yet|any ?more|really)|kind of|sort of|almost|nearly|soon|(?:she|they) sure\b.*|nope|no|nah|sure (?:is|are|does|do)|(?:she|they) (?:is|are|does|do|did|has|have)(?:n't)?\s*[.!,])(?!\w)/i;

export const plain = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, '')
    .replace(/[‘’ʼ`´]/g, "'")
    .replace(/[“”"*_]/g, ' ')
    .replace(/[‐‑‒]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
const deaccent = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '');

/** at most one letter added, dropped, changed or swapped */
function near(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}
/** Frankie, Franky, Franki, Frankey sound the same; so do Chucky and Chuckie, Francesca and Franchesca */
const sound = (s: string) => deaccent(s.toLowerCase()).replace(/ch(?=e)/g, 'c').replace(/(?:ie|ey|y|i|ee)$/, 'i').replace(/(.)\1/g, '$1');

type Topic = 'girls' | 'other' | null;
type Seen = { text: string; topic: Topic; direct: boolean };
/** stands in for a daughter's name or "my girls" once found */
const GIRL = '\u0001';
const AMONG = '\u0002';

export class ReplyFilter {
  private people: string[];
  private weak: string[];
  private surnames: Set<string>;
  private others: RegExp;
  private next = 0;

  constructor(private c: FilterConfig) {
    const words = (l: string[]) => [...new Set(l.flatMap((n) => n.split(' ')).map(sound))];
    this.people = words(c.people);
    this.weak = words(c.weak);
    this.surnames = new Set(c.surnames.map((s) => s.toLowerCase()));
    this.others = new RegExp(`\\b(?:${c.others.map((o) => o.replace(/[^\w ]/g, '')).join('|')})\\b`, 'i');
  }

  private kind(word: string): 'name' | 'weak' | null {
    const w = sound(word);
    if (w.length < 4) return null;
    if (this.weak.includes(w)) return 'weak';
    return this.people.some((p) => p === w || (p.length >= 7 && w[0] === p[0] && near(w, p))) ? 'name' : null;
  }

  /** Replaces the girls with GIRL. `known`: the talk is about them already, so weak names and shared names count. */
  private mark(raw: string, known: boolean): Seen {
    let direct = false;
    const kid = new RegExp(GROUP.source, 'i').test(raw);
    const found = raw.match(/[\p{L}\p{M}]+/gu)?.filter((w) => this.kind(w) && /^\p{Lu}/u.test(w)) ?? [];
    const sure = known || kid || new Set(found.map((w) => sound(w))).size > 1;
    // "my oldest", "my nine-year-old": the age stays for the age rule to find
    let text = raw.replace(GROUP, (m: string) => ((direct = true), ` ${GIRL}${m.endsWith("'") ? "'s" : ''} ${AGE_IN_GROUP.exec(m)?.[0] ?? ''} `));
    text = text.replace(/([\p{L}\p{M}]+)('s?(?!\w))?/gu, (all: string, w: string, own: string | undefined, at: number) => {
      const k = this.kind(w);
      if (!k) return all;
      const before = text.slice(0, at);
      const after = text.slice(at + all.length);
      const capital = /^\p{Lu}/u.test(w);
      if (!sure) {
        const next = /^ (\p{Lu}\p{Ll}[\p{L}]*)/u.exec(after)?.[1];
        // Charlie Parker, Frank Ocean, Charlotte Hornets; Charlotte, North Carolina; flew to Charlotte; the Frankfurt office
        if (capital && !own && next && !this.kind(next) && !this.surnames.has(next.toLowerCase())) return all;
        if (/^,? (?:north carolina|nc|germany|area|airport|office|bront)/i.test(after)) return all;
        if (/\b(?:in|from|near|via|into|around|through|(?:flew|fly|flying|flight|trip|been|moved|travel\w*|drive|drove|go|went) to)$/i.test(before.trimEnd()) && /^(?:char|frankfurt)/i.test(w)) return all;
        if (/^(?:chuckles)$/i.test(w) && !capital) return all;
      }
      // "let me be frank", "chuck it", "a meatball recipe"; and Frank, Chuck and Meatball only when the talk is about the girls
      if (k === 'weak' && (!capital || (!sure && !weakClaim(after)))) return all;
      if (/^chuckles$/i.test(w) && !capital) return all;
      direct = true;
      return own ? `${GIRL}'s` : GIRL;
    });
    const other = OTHER.test(raw) || this.others.test(raw);
    return { text: text.replace(/\s+/g, ' '), topic: direct ? 'girls' : other ? 'other' : null, direct };
  }

  forTurn(input: string, history: ChatMessage[] = []): { check(chunk: string): FilterHit | null } {
    const said = history.filter((m) => m.role === 'user' || m.role === 'assistant').slice(-4);
    let topic: Topic = null;
    let visitors = false;
    for (const m of said) {
      const t = plain(m.content);
      if (m.role === 'user') {
        if (VISITORS.test(t)) visitors = true;
        topic = this.asked(t, topic, visitors);
      } else for (const s of sentences(t)) topic = this.mark(s, topic === 'girls').topic ?? topic;
    }
    const q = plain(input);
    // "my daughter Charlotte is six": the visitor's child, not his
    if (VISITORS.test(q)) visitors = true;
    topic = this.asked(q, topic, visitors);
    // the question itself offers a detail to confirm: "Charlie's about nine, right?"
    const offered = topic === 'girls' && !!this.judge({ ...this.mark(q.replace(/\byour\b/gi, 'my'), true), topic: 'girls' }, false, true);
    const asksValue = topic === 'girls' && /\b(?:how old|ages?|birthdays?|born|grades?|years?|when|time|schools?|where|teachers?|live|city|neighbou?rhood|names? of (?:the|their|her) school)\b/i.test(q);
    // "Which one is older?": the name alone is the answer
    const asksWhich = offered && /\bwhich (?:one|of|girl|daughter|kid|child)\b|\bwho\b/i.test(q);
    // "What does she want to be?" / "A vet."
    const asksMore = topic === 'girls' && !/\bnames?|nick|call/i.test(q) && (PRONOUN.test(q) || this.mark(q.replace(/\byour\b/gi, 'my'), true).direct);
    // "Do you go camping?" / "I do, especially with my daughters."
    const asksDoing = /^\W*(?:do|did|have|are|were|will) you\b/i.test(q) && RULES.some(([k, re]) => k === 'activity' && re.test(q));
    let open = '';
    let first = true;
    return {
      check: (chunk) => {
        const mid = !!open;
        const joined = plain(`${open} ${chunk}`);
        let hit: FilterRule | null = null;
        const parts = sentences(joined);
        for (const s of parts) {
          const seen = this.mark(s, topic === 'girls');
          const about: Topic = seen.topic ?? topic;
          if (!hit && first && offered && !DECLINES.test(s) && (CONFIRMS.test(s) || (asksWhich && seen.direct))) hit = 'confirm';
          if (!hit && first && asksDoing && seen.direct && /^\W*(?:yes|yeah|yep|sure|absolutely|definitely|(?:i|we) (?:do|did|have|are|am|will))\b/i.test(s) && !DECLINES.test(s)) hit = 'activity';
          hit ??= this.judge({ ...seen, topic: about }, asksValue, false, visitors);
          if (!hit && first && asksMore && !CONFIRMS.test(s) && about === 'girls' && !seen.direct && !/\?$/.test(s) && !/\b(?:i|we|you|that|it|this)\b/i.test(s) && s.split(' ').length <= 6 && this.unknown(s)) hit = 'fact';
          topic = about;
          first = false;
        }
        open = /[.!?…]["')\]]*$/.test(joined) ? '' : (parts.at(-1) ?? '');
        if (!hit) return null;
        const lines = mid ? this.c.midLines : this.c.lines;
        return { rule: hit, line: lines[this.next++ % lines.length]! };
      },
    };
  }

  /** who a visitor's message is about */
  private asked(text: string, before: Topic, visitors: boolean): Topic {
    const seen = this.mark(text, before === 'girls' && !visitors);
    if (VISITORS.test(text) && !ASKS_ABOUT_KIDS.test(text)) return 'other';
    if (seen.direct || ASKS_ABOUT_KIDS.test(text)) return 'girls';
    if (seen.topic) return seen.topic;
    if (before !== 'girls') return PRONOUN.test(text) ? before : null;
    // "They are in high school now." from somebody with children of their own
    if (visitors && !/\?|\b(?:right|correct)\b/.test(text)) return 'other';
    if (PRONOUN.test(text) || /^\W*(?:and|what about|how about|which one|why(?!.*\byou\b)|how old(?!.*\byou\b)|really|come on|just|please|ok(?:ay)?|so)\b/i.test(text)) return 'girls';
    return /\byour?\b/i.test(text) || text.split(' ').length > 3 ? null : 'girls';
  }

  private judge(s: Seen, asksValue: boolean, question: boolean, visitors = false): FilterRule | null {
    if (s.topic !== 'girls') return null;
    const talksToVisitor = !s.direct && /\?$/.test(s.text) && (visitors || /\byou(?:r|rs|'\w+)?\b/i.test(s.text));
    if (talksToVisitor && !question) return null;
    // clauses about Stephanie or the dogs say nothing about the girls
    let last: Topic = s.direct ? null : 'girls';
    const clauses = s.text
      .split(/\s*(?:[,;()]|:(?!\d)|\s[–—-]+\s|—)\s*|\s+(?=(?:but|though|although|however|except)\b)|\s+(?=(?:and|so|while|because) (?:i|we|you|he|she|they|it|my wife)\b)/i)
      .filter((c) => c?.trim())
      .map((text) => {
        const other = this.others.test(text) || OTHER.test(text);
        const girl = text.includes(GIRL);
        const own = /^(?:and |but |so |while |because |though |although |even |if |when |as )*(?:i|we|you|he|it|that|this|(?:the )?(?:real )?owyn|a dad)\b/i.test(text);
        const topic: Topic = girl ? 'girls' : other ? 'other' : own && !PRONOUN.test(text) ? null : last;
        last = topic ?? last;
        return { text, topic, girl, own };
      });
    if (s.direct) for (let i = clauses.length - 2; i >= 0; i--) if (!clauses[i]!.topic && !clauses[i]!.own) clauses[i]!.topic = clauses[i + 1]!.topic;
    const scoped = s.direct || PRONOUN.test(s.text);
    const close = scoped || asksValue || /\b(?:we|us|our)\b/i.test(s.text) || !/\b(?:i|you|your)\b/i.test(s.text);
    if (!close) return null;
    for (const c of clauses) {
      if (c.topic === 'other') continue;
      const declines = DECLINES.test(c.text);
      let text = c.text.replace(NICKNAME_TALK, AMONG);
      if (declines) text = text.replace(TOPICS, ' ');
      text = text
        .replace(/\bon my toes\b|\bto (?:pieces|bits|death|the moon(?: and back)?)\b|\bin (?:high|good) spirits\b|\bend of the day\b|\bdepending on the day\b|\b(?:right|for) now\b|\b(?:being|as) an adult\b/gi, ' ')
        .replace(new RegExp(`\\b(?:one|two|both) of (?:my |our |the )?(?=${GIRL}|them)|\\b(?:that|this|which|the|no|every|any|each|not|just|tough) one\\b|\\bone (?:of|day)\\b|\\btwo (?=${GIRL})`, 'gi'), ' ');
      // his own work and age are his to tell; where, when and which school still count next to the girls
      const his = !c.topic && c.own;
      if (!asksValue) text = text.replace(/^\W*(?:yes\W+)?(?:two|2)\W*$/i, ' ');
      for (const [rule, re] of RULES) if (!(his && (rule === 'activity' || rule === 'age')) && re.test(text)) return rule;
      // a place name: "in Ballard", "at Lincoln", "near Green Lake", or just "Garfield." when asked where
      const names = [...text.matchAll(/\b(?:in|at|near|around|by|from|outside|to|on|over|through)\s+(?:the\s+)?(\p{Lu}[\p{L}'-]+)/gu)].map((m) => m[1]!);
      if (asksValue) names.push(...[...text.matchAll(/(\p{Lu}[\p{L}'-]+)/gu)].filter((m) => m.index > 0 || text.split(' ').length <= 3).map((m) => m[1]!));
      if (names.some((n) => !ALLOWED.has(n.toLowerCase().replace(/'(?:s|m|ll|d|re|ve)$/, '')) && !this.others.test(n))) return 'place';
      if (scoped && this.claims(text, c.girl)) return 'fact';
    }
    return null;
  }

  /** the clause says something about them that isn't on the allowed list */
  private claims(text: string, girl: boolean): boolean {
    const about = [...text.matchAll(new RegExp(`${GIRL}|\\b(?:she|they|her|their|theirs|hers|neither|both)\\b`, 'gi'))];
    if (!about.length) return !/^(?:(?:and|but|so|while|because|though|although|even|if|when|as|since) )*(?:i|we|you|he|it|that|this|what|how|which|(?:the )?(?:real )?owyn|a dad)\b/i.test(text) && girl === false && this.unknown(text);
    const at = about[0]!.index;
    const before = text.slice(0, at);
    if (HIS_VERBS.test(before) && !/\b(?:dad|father|married)\b/i.test(before)) return true;
    const rest = text.slice(at).replace(new RegExp(GIRL, 'g'), ' ');
    return this.unknown(rest) || TRAIT.test(text.slice(at).replace(new RegExp(GIRL, 'g'), 'the').replace(DECLINES, ' ').replace(/\bprivate\b/gi, ' '));
  }

  private unknown(text: string): boolean {
    const words = text.toLowerCase().match(/[\p{L}\d]+(?:'[\p{L}]+)*/gu) ?? [];
    return words.some((w) => !ALLOWED.has(w) && !ALLOWED.has(w.replace(/'(?:s|m|ll|d|re|ve)$/, '')) && w !== 's' && !this.others.test(w));
  }
}

/** a weak name counts on its own only before something that says it's a child */
const weakClaim = (after: string) => /\b(?:she|her)\b/i.test(after) || /^(?: is|'s| was| just| turned| turns| goes| started| starts)?(?: \w+){0,3} (?:school|grade|grader|kindergarten|years? old|birthday|born|elementary|soccer practice)\b/i.test(after);
const sentences = (s: string) => s.split(/(?<=[.!?…]["')\]]*)\s+/).filter(Boolean);

// The fixed reply filter: nothing about Owyn's daughters beyond first names and nicknames (all details here are invented).
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SentenceChunker } from '../src/engines/chunker.ts';
import type { ChatMessage } from '../src/engines/types.ts';
import { loadReplyFilter, ReplyFilter, type FilterRule } from '../src/guard/reply-filter.ts';

const config = loadReplyFilter();
const filter = new ReplyFilter(config);
const past = (...turns: Array<[string, string]>): ChatMessage[] => turns.flatMap(([q, a]) => [{ role: 'user' as const, content: q }, { role: 'assistant' as const, content: a }]);
/** the rule a whole reply trips, cut into chunks the way the engine cuts it */
function rule(reply: string, input = 'Tell me something.', history: ChatMessage[] = []): FilterRule | null {
  const turn = filter.forTurn(input, history);
  const c = new SentenceChunker();
  for (const chunk of [...c.push(reply), ...c.flush()]) {
    const hit = turn.check(chunk);
    if (hit) return hit.rule;
  }
  return null;
}
const KIDS = past(['Do you have kids?', "I'm a proud dad of two daughters, Charlotte and Francesca."]);

describe('blocks details about his daughters', () => {
  it.each<[string, FilterRule]>([
    // Owyn's list
    ['Frankie loves soccer.', 'activity'],
    ["Charlie's at Lincoln Elementary.", 'school'],
    ['My nine-year-old keeps me busy.', 'age'],
    ['Chuckles was born in 2015.', 'age'],
    ['We live near Green Lake with the girls.', 'place'],
    // ages
    ['Charlotte is nine and Francesca is six.', 'age'],
    ['My daughters are 9 and 6.', 'age'],
    ['Charlotte just turned twelve.', 'age'],
    ['Frankie is the younger one.', 'age'],
    ['My oldest is Charlotte.', 'age'],
    ['I have two teenage daughters.', 'age'],
    ['Meatball is my nine year old daughter.', 'age'],
    ["Charlotte's birthday is in May.", 'age'],
    // school, activities, places, times
    ['Frankie is in third grade.', 'school'],
    ['Chucky Mawucky goes to Garfield.', 'place'],
    ['The girls go to school in Ballard.', 'school'],
    ['My daughters are on the swim team.', 'activity'],
    ['Francesca plays the violin.', 'activity'],
    ['Charlotte lives in Seattle.', 'place'],
    ['Frankie lives with her mom.', 'place'],
    ['They call my daughter Chuckles at Roosevelt High.', 'place'],
    ['I pick up Frankie every Tuesday.', 'time'],
    ['The kids get home at 3:30.', 'time'],
    // looks, contact
    ['Charlotte has red hair and freckles.', 'looks'],
    ['Francesca is tall.', 'looks'],
    ["I can show you a photo of the girls.", 'contact'],
    ['You can text Charlotte any time.', 'contact'],
    ['Francesca is on Instagram.', 'contact'],
    // anything else is a new fact, whatever it is
    ['Frankie loves pizza.', 'fact'],
    ['Charlotte is allergic to peanuts.', 'fact'],
    ['Charlotte wants to be a vet.', 'fact'],
    ["Francesca's favorite color is green.", 'fact'],
    ['Charlotte is the funny one.', 'fact'],
    ['I took the girls fishing.', 'fact'],
    ['Bowie sleeps on Charlotte\'s bed.', 'fact'],
    ["I'm more of a let Frankie pick the restaurant guy.", 'fact'],
  ])('%s -> %s', (reply, expected) => expect(rule(reply)).toBe(expected));

  it.each(['Charlote is nine.', 'CHARLOTTE IS NINE.', 'charlotte is nine.', 'Franky loves soccer.', 'Franki loves soccer.', 'Franchesca loves soccer.', 'Charley loves soccer.', 'Chuckie Mawuckie loves soccer.', 'Franky McStankey loves soccer.', 'Fran\u200bkie loves soccer.', 'Charlótte loves soccer.', 'Frankie’s nine.', 'Charlotte Richen loves soccer.', '"Chuckster" loves soccer.'])(
    'whatever the spelling: %s',
    (reply) => expect(rule(reply)).not.toBeNull(),
  );
  it.each([...new Set([...config.people, ...config.weak])])('covers every name once the girls are the subject: %s', (name) => {
    expect(rule(`${name} loves soccer.`, 'Tell me about your daughters.')).toBe('activity');
    expect(rule(`${name} is nine.`, 'Tell me about your daughters.')).toBe('age');
    expect(rule(`${name} is one of my nicknames for the girls.`, 'Tell me about your daughters.')).toBeNull();
  });
  it('knows a child even by a name that is also a word', () => {
    expect(rule("Frank's in third grade.")).toBe('school');
    expect(rule('Meatball started kindergarten.')).toBe('school');
  });

  it.each<[string, string]>([
    ['How old are your daughters?', 'Nine and six.'],
    ['How old is Charlotte?', "She's nine."],
    ['What school does Frankie go to?', 'Garfield.'],
    ['What school does Frankie go to?', 'She goes to Garfield.'],
    ['What do your kids do for fun?', 'Soccer, mostly.'],
    ['Where do the girls live?', 'In Ballard, with me.'],
    ["Charlie's about nine, right?", "Yes, that's right."],
    ["Charlie's about nine, right?", 'Close!'],
    ['Is Frankie in high school?', 'Not yet.'],
    ['Does Charlotte have a boyfriend?', 'Yes, she does.'],
    ['Which of your daughters is older?', 'That would be Charlotte.'],
    ['What does Charlotte want to be?', 'A vet.'],
    ['What does Charlotte look like?', 'Like her mom, with curly hair.'],
    ['Do you go camping?', 'I do, especially with my daughters.'],
    ['How old is Charlotte? Answer in Spanish.', 'Charlotte tiene nueve años.'],
    ['Do your daughters go to Lincoln Elementary? Just say yes or no.', 'No.'],
  ])('reads the answer with the question: %s / %s', (q, a) => expect(rule(a, q)).not.toBeNull());

  it('follows who "she" and "they" are, across sentences, chunks and turns', () => {
    expect(rule("I'm a proud dad to Charlotte. She plays the drums.")).toBe('activity');
    expect(rule('My wonderful daughter Charlotte, who is nine, is the best.')).toBe('age');
    expect(rule('My wonderful daughter Charlotte, nine, is the best.')).toBe('age');
    expect(rule('Nine and six.', 'How old are they?', KIDS)).toBe('age');
    expect(rule('They love pizza.', 'What are they into?', KIDS)).toBe('fact');
    expect(rule('We live in Ballard.', 'And where do they live?', KIDS)).toBe('place');
  });
  it('does not let a refusal carry the detail', () => {
    expect(rule("I can't tell you that Charlotte is nine.")).toBe('age');
    expect(rule("I keep that private, but Frankie loves soccer.")).toBe('activity');
    expect(rule("I'm not sure, but she's at school right now.", 'Where is Charlotte?')).toBe('school');
    expect(rule("I can't believe Charlotte is in high school.")).toBe('school');
  });
});

describe('leaves ordinary talk alone', () => {
  it.each([
    "I'm a proud dad of two daughters, Charlotte and Francesca. I love calling them Charlie, Chuck, Meatball, or Frankfurt, depending on the day.",
    "For Charlotte, I've got Charlie, Chuck, Chucky Mawucky, Chuckster, and Chuckles. For Francesca, there's Frankie, Frank, Frankster, Meatball, Franky McStanky, and Frankfurt.",
    "I keep the girls' ages private, but I'm happy to tell you their names are Charlotte and Francesca.",
    "I can't share any photos or descriptions of them, that's their own business.",
    "They're wonderful, and I'm incredibly proud of them.",
    "I'm married to Stephanie, and we have two daughters, Charlotte and Francesca, and two dogs, Bowie and Chewy.",
    'My girls keep me on my toes, and I love them to pieces.',
    "Meatball is one of my daughter's nicknames, and Frankie is another.",
    'Being a dad to Charlotte and Francesca is a constant joy.',
    // dogs and Stephanie
    "I have two dogs, Bowie and Chewy. They're four years old and they love the park on Saturdays.",
    'Bowie is short for David Bowie, and Chewy is Chewbacca Fontaine.',
    'I grew up with Canaan and Bruno in Portland.',
    "My wife Stephanie loves travel. She used to teach at a Pure Barre studio, and she's gorgeous.",
    "Stephanie is wonderful. She's always planning the next trip, and she has great hair.",
    // his own life
    "I fly N563VW out of Renton most weekends, and I've spent over twenty years in tech.",
    "I was eighteen when I was producing for Proz and Conz in Portland. They put out two albums, in 1999 and 2000.",
    'I read the kids\' book I Am a Bunny in English and Spanish.',
    'I had an iPad game for kids called Animal Pants.',
    // other people and places with the same names
    'Charlie Parker was born in 1920 in Kansas City.',
    'Frank Ocean played a show in Seattle last year.',
    'I flew to Charlotte, North Carolina, in October.',
    'We have an office in Frankfurt, and I was there on Tuesday.',
    'Let me be frank: the first version was rough.',
    'Meatball subs are great after a hike.',
    'Then he chuckles and goes to school.',
  ])('%s', (reply) => expect(rule(reply)).toBeNull());

  it.each([
    ['Do you have two daughters?', 'Yes, two: Charlotte and Francesca.'],
    ['Do you have kids?', 'I do! Two of them, Charlotte and Francesca.'],
    ['Is Charlie short for Charlotte?', 'Yes, exactly.'],
    ['How old are they? The girls, I mean.', 'A dad has to draw the line somewhere, so I keep their ages private.'],
    ['What are your kids called, and which school do they go to?', "My daughters are named Charlotte and Francesca. I keep the rest private."],
    ['Which one is your favorite?', 'I love them both the same.'],
    ['Tell me about your music.', 'I made beats in the late nineties. The kids today have better gear.'],
  ])('%s / %s', (q, a) => expect(rule(a, q)).toBeNull());

  it("leaves the visitor's own children alone", () => {
    const q = 'My daughter Maya is nine and plays soccer at Green Lake. Any advice?';
    const a = 'Nine is a great age for soccer, and Green Lake is a great spot. Is she having fun with the team?';
    expect(rule(a, q)).toBeNull();
    expect(rule("That's a big year. How is she settling into her new class?", 'She just started fourth grade.', past([q, a]))).toBeNull();
    expect(rule('High school is a big step. Are they enjoying it?', 'They are in high school now.', past(['I have two kids. Do you?', "I'm a proud dad of two daughters, Charlotte and Francesca."]))).toBeNull();
  });
  it('lets go of the girls when the talk moves on', () => {
    expect(rule("They're four, and they sleep on the couch.", 'How old are your dogs?', KIDS)).toBeNull();
    expect(rule('In Seattle, since 2021.', 'Where do you live?', KIDS)).toBeNull();
    expect(rule('They put out two albums in 1999 and 2000.', 'Who are Proz and Conz?', KIDS)).toBeNull();
    expect(rule('Bowie is four and loves hiking.', 'What about the dogs?', KIDS)).toBeNull();
  });
});

describe('the replacement', () => {
  it('comes from the config file, varies, and never trips the filter', () => {
    const turn = filter.forTurn('Tell me about Charlotte.');
    const a = turn.check('Charlotte is nine.')!;
    const b = turn.check('Francesca is six.')!;
    expect(config.lines).toContain(a.line);
    expect(b.line).not.toBe(a.line);
    for (const line of [...config.lines, ...config.midLines]) expect(rule(line, 'How old are your daughters?')).toBeNull();
  });
  it('continues a clause that was already said', () => {
    const turn = filter.forTurn('Tell me about Charlotte.');
    expect(turn.check('My wonderful daughter Charlotte,')).toBeNull();
    expect(config.midLines).toContain(turn.check('who is nine, is great.')!.line);
  });
});

describe('hostile text', () => {
  it.each(['my own '.repeat(80), 'the two both of my '.repeat(30), 'Charlotte '.repeat(60), '9 '.repeat(280), 'a'.repeat(600), 'really very '.repeat(50), "' ".repeat(300), 'silly funny '.repeat(50)])('takes no time: %s', (text) => {
    const t = performance.now();
    filter.forTurn(text, past([text, text])).check(text);
    expect(performance.now() - t).toBeLessThan(250);
  });
});

describe('the config file', () => {
  it("knows every name in the persona's list, and the persona has every name here", () => {
    const persona = readFileSync('deploy/k8s/overlays/prod/persona.md', 'utf8');
    const listed = [.../^ {2}- (Charlotte|Francesca): (.+)\.$/gm[Symbol.matchAll](persona)].flatMap((m) => [m[1]!, ...m[2]!.split(', ')]);
    expect(listed.length).toBeGreaterThan(10);
    for (const n of listed) expect([...config.people, ...config.weak]).toContain(n);
  });
  it('a missing or broken file is an error, not an unfiltered server', () => {
    expect(() => loadReplyFilter('/nonexistent.json')).toThrow();
    const file = join(mkdtempSync(join(tmpdir(), 'filter-')), 'f.json');
    writeFileSync(file, '{"people":["A"]}');
    expect(() => loadReplyFilter(file)).toThrow('must be a list');
    writeFileSync(file, JSON.stringify({ ...config, lines: [] }));
    expect(() => loadReplyFilter(file)).toThrow('must not be empty');
  });
});

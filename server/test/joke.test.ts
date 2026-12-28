// The [joke] mark: taken out of the reply stream, and passed to the page as turn.end `joke`.
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ServerMessage } from '../../shared/protocol.ts';
import { JokeMark } from '../src/engines/joke-mark.ts';
import { createFakes, startServer, type TestServer } from './harness/main-server.ts';

const strip = (pieces: string[]) => {
  const m = new JokeMark();
  return { text: pieces.map((p) => m.push(p)).join('') + m.flush(), found: m.found };
};

describe('joke mark', () => {
  it('is removed however the stream cuts it', () => {
    const reply = 'I told my plane a joke. It did not land. [joke]';
    for (let i = 0; i <= reply.length; i++)
      expect(strip([reply.slice(0, i), reply.slice(i)])).toMatchObject({ found: true, text: expect.stringMatching(/^I told my plane a joke\. It did not land\. ?$/) });
    expect(strip([...reply]).text).not.toContain('[');
    expect(strip(['Ha. [JOKE]', ' Anyway.'])).toEqual({ text: 'Ha. Anyway.', found: true });
  });

  it('leaves other text alone', () => {
    expect(strip(['An array is a[', 'j] and [jo', 'hn] said so ['])).toEqual({ text: 'An array is a[j] and [john] said so [', found: false });
  });
});

describe('turn.end joke', () => {
  let s: TestServer;
  afterEach(() => s.stop());
  const RULE = 'write [joke] at the very end';

  async function server() {
    const dir = await mkdtemp(join(tmpdir(), 'owyn-joke-'));
    await writeFile(join(dir, 'notes.md'), `## jokes\n\nIf it is a joke, ${RULE}.\n`);
    const fakes = createFakes();
    fakes.reply = async function* () {
      yield 'Why did the pilot cross the runway? ';
      yield 'To get to the other side. [jo';
      yield 'ke]';
    };
    s = await startServer({ SCENE_NOTES_FILE: join(dir, 'notes.md'), TURNS_PER_MINUTE: '30' }, fakes);
    return { fakes, c: await s.session() };
  }
  const text = (got: ServerMessage[]) => got.flatMap((m) => (m.type === 'reply.text.delta' || m.type === 'reply.text.done' ? [m.text] : [])).join('');

  it('is never shown, spoken or remembered, and is reported only to a page that asked', async () => {
    const { fakes, c } = await server();
    let got = await c.turn('tell me a joke');
    expect(got.at(-1)).not.toHaveProperty('joke');
    expect(fakes.llmCalls[0]![0]!.content).not.toContain(RULE);
    c.send({ type: 'scene', outfit: 'clown', jokes: true });
    got = await c.turn('another one');
    expect(got.at(-1)).toMatchObject({ reason: 'complete', joke: true });
    expect(fakes.llmCalls[1]![0]!.content).toContain(RULE);
    expect(text(got)).toContain('other side.');
    expect(text(got)).not.toMatch(/\[|joke\]/);
    expect(fakes.spoken.join(' ')).not.toMatch(/\[|joke\]/);
    await c.turn('and again');
    expect(JSON.stringify(fakes.llmCalls[2]!.slice(1))).not.toContain('[joke]');
  });

  it('does not follow a turn from someone who is upset', async () => {
    const { fakes, c } = await server();
    c.send({ type: 'scene', outfit: 'clown', jokes: true });
    const got = await c.turn('I feel so sad and lonely since my dog died');
    expect(got.at(-1)).not.toHaveProperty('joke');
    expect(fakes.spoken.join(' ')).not.toContain('[');
  });
});

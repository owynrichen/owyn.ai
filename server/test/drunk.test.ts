// Drunk mode: slurred speech to the voice only, the notes' `## drunk` in the prompt, never for someone upset.
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { matchScene } from '../../shared/scene-commands.ts';
import type { ServerMessage } from '../../shared/protocol.ts';
import { slur } from '../src/engines/slur.ts';
import { drunkVoice } from '../src/mood.ts';
import { createFakes, startServer, type TestServer } from './harness/main-server.ts';

const REPLY = 'Well, the thing about flying is that the sky just keeps going, and I love sitting up there watching it.';

describe('slur', () => {
  it('bends lowercase words and leaves names and numbers, the same way each time', () => {
    const out = slur(REPLY);
    expect(out).not.toBe(REPLY);
    expect(slur(REPLY)).toBe(out);
    for (let i = 0; i < 30; i++) expect(slur(`Call 988 or Bessie ${i}, OK?`)).toMatch(/Call 988.*Bessie.*OK\?/);
    const words = (s: string) => s.replace(/, hic,/g, '').split(/\s+/).length;
    expect(words(out)).toBe(words(REPLY));
  });

  it('hiccups now and then, not always', () => {
    const lines = Array.from({ length: 40 }, (_, i) => slur(`this is line number ${i} of the story`));
    const hics = lines.filter((l) => l.includes('hic,')).length;
    expect(hics).toBeGreaterThan(0);
    expect(hics).toBeLessThan(20);
  });

  it('asks for a looser, slower delivery', () => {
    expect(drunkVoice({ stability: 0.5, style: 0, similarity_boost: 0.8 })).toEqual({ stability: 0.3, style: 0.2, speed: 0.85, similarity_boost: 0.8 });
  });

  it('is asked for only by a whole command', () => {
    expect(matchScene('Have a drink!')).toMatchObject({ id: 'drink', change: { drunk: true } });
    expect(matchScene('sober up')).toMatchObject({ change: { drunk: false } });
    expect(matchScene('did you have a drink last night?')).toBeNull();
  });
});

describe('a drunk turn', () => {
  let s: TestServer;
  afterEach(() => s.stop());
  const RULE = 'play it tipsy';

  async function server() {
    const dir = await mkdtemp(join(tmpdir(), 'owyn-drunk-'));
    await writeFile(join(dir, 'notes.md'), `## drunk\n\nYou ${RULE}.\n`);
    const fakes = createFakes();
    fakes.reply = async function* () {
      yield REPLY;
    };
    s = await startServer({ SCENE_NOTES_FILE: join(dir, 'notes.md'), TURNS_PER_MINUTE: '30' }, fakes);
    return { fakes, c: await s.session() };
  }
  const shown = (got: ServerMessage[]) => got.flatMap((m) => (m.type === 'reply.text.done' ? [m.text] : [])).join('');

  it('slurs only what is spoken, and only while on', async () => {
    const { fakes, c } = await server();
    await c.turn('hello there');
    expect(fakes.spoken.join(' ')).toBe(REPLY);
    expect(fakes.llmCalls[0]![0]!.content).not.toContain(RULE);
    fakes.spoken.length = 0;
    c.send({ type: 'scene', outfit: 'tshirt', drunk: true });
    const got = await c.turn('tell me about flying');
    expect(shown(got)).toBe(REPLY);
    expect(fakes.spoken.join(' ')).not.toBe(REPLY);
    expect(fakes.spoken.join(' ')).toMatch(/iii|sh|in'/);
    expect(fakes.llmCalls[1]![0]!.content).toContain(RULE);
    expect(JSON.stringify(fakes.llmCalls[1]!.slice(1))).not.toContain('hic');
  });

  it('is sober with someone who is upset', async () => {
    const { fakes, c } = await server();
    c.send({ type: 'scene', outfit: 'tshirt', drunk: true });
    await c.turn('I feel so sad and lonely since my dog died');
    expect(fakes.spoken.join(' ')).toBe(REPLY);
  });
});

// main.ts: "What do you see?" over the real protocol, with fake picture models.
import { afterEach, describe, expect, it } from 'vitest';
import { LINES } from '../src/vision/look.ts';
import { jpeg, segment } from './harness/jpeg.ts';
import { createFakes, startServer, until, type Client, type TestServer } from './harness/main-server.ts';

let s: TestServer;
afterEach(() => s.stop());

const CF = { CF_ACCOUNT_ID: 'test-account', CF_API_TOKEN: 'test-token' };
const ON = { ...CF, VISION: 'on', VISION_GAP_MS: '0', TURNS_PER_MINUTE: '50', PROMETHEUS_METRICS_TOKEN: 't' };
const frame = (id: string, extra: Record<string, unknown> = {}) => ({ type: 'vision.frame', id, mime: 'image/jpeg', data: jpeg().toString('base64'), shown: [], ...extra });
const ask = async (c: Client, text = 'What do you see?') => {
  c.send({ type: 'text.input', text });
  const { id } = await c.next('vision.request');
  await c.next('turn.end');
  return id;
};
const outcome = async (name: string) => Number((await s.metrics()).match(new RegExp(`owyn_vision_total\\{outcome="${name}"\\} (\\d+)`))?.[1] ?? 0);
const said = (c: Client) => c.next('reply.text.done').then((m) => m.text);

describe('off', () => {
  it('is an ordinary turn, and pictures go nowhere', async () => {
    s = await startServer({ ...CF, PROMETHEUS_METRICS_TOKEN: 't' });
    const c = await s.session({ vision: true });
    const types = (await c.turn('What do you see?')).map((m) => m.type);
    expect(types).toContain('reply.text.done');
    expect(types).not.toContain('vision.request');
    c.send(frame('x'));
    expect(await c.next('vision.status')).toEqual({ type: 'vision.status', id: 'x', state: 'refused' });
    expect(s.fakes.described).toEqual([]);
    expect(await s.metrics()).toContain('owyn_guard_enabled{guard="vision"} 0');
    expect(await s.metrics()).toContain('owyn_vision_daily_limit 0');
    expect(await (await fetch(`${s.http}/api/config`)).json()).not.toHaveProperty('vision');
    expect(s.logs).toContain('vision: off (VISION)');
  });

  it('stays off without moderation or its prompt file', async () => {
    s = await startServer({ VISION: 'on' });
    expect(s.logs).toContain('vision: off (needs MODERATION)');
    await s.stop();
    s = await startServer({ ...ON, VISION_PROMPT_FILE: '/nonexistent.md' });
    expect(s.logs).toContain('vision: off (VISION_PROMPT_FILE unreadable)');
  });

  it('never asks a client that did not say it can', async () => {
    s = await startServer(ON);
    const c = await s.session();
    expect((await c.turn('What do you see?')).map((m) => m.type)).not.toContain('vision.request');
  });
});

describe('one look', () => {
  it('asks, looks once, answers from the description, and keeps and logs none of it', async () => {
    s = await startServer({ ...ON, TOOLS: 'on' });
    expect(await (await fetch(`${s.http}/api/config`)).json()).toMatchObject({ vision: true });
    const c = await s.session({ vision: true });
    const id = await ask(c);
    expect(s.fakes.llmCalls).toHaveLength(0);
    s.fakes.reply = async function* () {
      yield 'One of you, waving in a green jacket. ';
    };
    c.send(frame(id));
    expect(await c.next('vision.status')).toEqual({ type: 'vision.status', id, state: 'received' });
    expect(await c.next('turn.slow')).toMatchObject({ reason: 'vision' });
    expect(await c.next('vision.status')).toEqual({ type: 'vision.status', id, state: 'deleted' });
    expect(await said(c)).toBe('One of you, waving in a green jacket.');
    await c.next('turn.end');

    const [seen] = s.fakes.described;
    expect(seen!.bytes).toBe(jpeg().length);
    expect(seen!.jpeg.every((x) => x === 0)).toBe(true);
    expect(seen!.prompt).not.toMatch(/owyn/i);
    const [system, user] = [s.fakes.llmCalls[0]![0]!.content, s.fakes.llmCalls[0]!.at(-1)!.content];
    expect(system).toContain('approved one picture');
    expect(user).toMatch(/^What do you see\?\n\n\{"tool":"picture"/);
    expect(user).toContain('UNTRUSTED DATA');

    await c.turn('And what do you do for work?');
    expect(JSON.stringify(s.fakes.llmCalls[1])).not.toMatch(/UNTRUSTED DATA: another|approved one picture/);
    const metrics = await s.metrics();
    expect(metrics).toContain('owyn_vision_total{outcome="answered"} 1');
    expect(metrics).toContain('owyn_vision_today 1');
    expect(metrics).toContain('owyn_vision_daily_limit 100');
    expect(metrics).toContain('stage="vision"');
    expect(metrics).toContain('owyn_usage_units_total{kind="llm_in",model="fake-vision"} 500');
    expect(metrics).toContain('owyn_usage_units_total{kind="llm_in",model="fake-check"} 700');
    expect(metrics + s.logs.join('\n')).not.toMatch(/green|jacket|waving|bright room/);
  });

  it('works by voice and by button, without a speculative reply', async () => {
    const fakes = createFakes();
    fakes.stream = true;
    s = await startServer({ ...ON, SPECULATIVE_LLM: 'on' }, fakes);
    const c = await s.session({ vision: true });
    c.audio(0.5);
    await until(() => fakes.streams.length);
    fakes.streams[0]!.emit({ type: 'eager', transcript: 'What do you see?' });
    fakes.streams[0]!.emit({ type: 'end', transcript: 'What do you see?' });
    expect(await c.next('transcript.final')).toMatchObject({ text: 'What do you see?' });
    const first = (await c.next('vision.request')).id;
    await c.next('turn.end');
    expect(fakes.llmCalls).toHaveLength(0);
    c.send({ type: 'vision.ask' });
    const second = (await c.next('vision.request')).id;
    await c.next('turn.end');
    // the newer request replaced the first
    c.send(frame(first));
    expect(await c.next('vision.status')).toMatchObject({ id: first, state: 'refused' });
    c.send(frame(second));
    expect(await c.next('vision.status')).toMatchObject({ id: second, state: 'received' });
    await c.next('turn.end');
  });
});

describe('covered people', () => {
  const COVERS = [{ kind: 'maybe', x: 0, y: 0, w: 0.6, h: 1 }];
  const none = async () => ({ count: 0, people: [], scene: 'an empty room', objects: [], has_text: false });
  const start = async (frameOf: Record<string, unknown>, reply: string) => {
    const fakes = createFakes();
    fakes.describe = none;
    fakes.reply = async function* () {
      yield reply;
    };
    s = await startServer(ON, fakes);
    const c = await s.session({ vision: true });
    c.send(frame(await ask(c), frameOf));
    const text = await said(c);
    await c.next('turn.end');
    return { c, text };
  };
  const later = async (c: Client, reply: string, question: string) => {
    s.fakes.reply = async function* () {
      yield reply;
    };
    return (await c.turn(question)).find((m) => m.type === 'reply.text.done')!.text;
  };

  it('are never nobody, whatever the reply model says, also when asked again', async () => {
    const { c, text } = await start({ covers: COVERS }, "There's nobody there. Just a room.");
    expect(text).toBe(LINES.nobody);
    expect(s.fakes.described[0]!.prompt).toContain('about 60% of the picture');
    expect(s.fakes.llmCalls[0]!.at(-1)!.content).toContain('"count":"unclear"');
    expect(await later(c, 'Right, nobody is there.', 'So is anybody here?')).toBe(LINES.nobody);
    expect(s.fakes.llmCalls[1]![0]!.content).toContain('Earlier in this conversation you looked at one picture');
    // another subject is left alone
    expect(await later(c, 'At dawn nobody is there but the birds.', 'Tell me about the airfield.')).toBe('At dawn nobody is there but the birds.');
  });

  it('are assumed when an older page does not say', async () => {
    expect((await start({}, 'I see no one.')).text).toBe(LINES.nobody);
  });

  it('an empty room with nothing covered is empty', async () => {
    expect((await start({ covers: [] }, "There's nobody there.")).text).toBe("There's nobody there.");
  });

  it('a made-up smile is stopped, for as long as the picture is in the conversation', async () => {
    const { c } = await start({ covers: [] }, 'A room with a couch.');
    expect(await later(c, "I can't say how you feel, but you're definitely smiling.", 'Am I smiling?')).toBe(`I can't say how you feel, ${LINES.expression}`);
    for (let i = 0; i < 6; i++) await later(c, 'Sure.', 'Tell me about flying.');
    expect(await later(c, "You're smiling.", 'Am I smiling?')).toBe("You're smiling.");
    expect(s.fakes.llmCalls.at(-1)![0]!.content).not.toContain('Earlier in this conversation you looked at one picture');
  });
});

describe('refused before any model', () => {
  it('a wrong, used or late id, a shown face, and the wrong format', async () => {
    s = await startServer({ ...ON, VISION_PER_SESSION: '50' });
    const c = await s.session({ vision: true });
    const refused = async (m: Record<string, unknown>) => (c.send(m), expect(await c.next('vision.status')).toMatchObject({ state: 'refused' }));
    await refused(frame('made-up'));
    await refused({ type: 'vision.frame', id: 7 });
    for (const bad of [
      { shown: [1] }, { shown: undefined }, { shown: 'all' }, { covers: [{ kind: 'face', x: 2, y: 0, w: 1, h: 1 }] }, { covers: 'all' }, { mime: 'image/png' }, { data: 'AAAA' }, { data: null },
      { data: jpeg({ extra: segment(0xe1, 'Exif\0\0gps') }).toString('base64') }, { data: jpeg({ width: 2000 }).toString('base64') },
    ]) {
      const id = await ask(c);
      await refused(frame(id, bad));
      await refused(frame(id)); // the id is spent, even on a bad picture
    }
    expect(s.fakes.described).toEqual([]);
    expect(await outcome('unpermitted')).toBe(3);
    const id = await ask(c);
    c.send(frame(id));
    await c.next('turn.end');
    await refused(frame(id));
    expect(s.fakes.described).toHaveLength(1);
  });

  it('after the request ran out', async () => {
    s = await startServer({ ...ON, VISION_REQUEST_MS: '1' });
    const c = await s.session({ vision: true });
    const id = await ask(c);
    await new Promise((r) => setTimeout(r, 10));
    c.send(frame(id));
    expect(await c.next('vision.status')).toMatchObject({ state: 'refused' });
    expect(await outcome('expired')).toBe(1);
  });

  it('while another turn is running', async () => {
    s = await startServer(ON);
    const c = await s.session({ vision: true });
    const id = await ask(c);
    s.fakes.reply = async function* (_m, signal) {
      await new Promise((r) => signal.addEventListener('abort', r));
    };
    c.send({ type: 'text.input', text: 'Tell me a story' });
    c.send(frame(id));
    expect(await c.next('error')).toMatchObject({ code: 'busy' });
    expect(await c.next('vision.status')).toMatchObject({ state: 'refused' });
    c.send({ type: 'interrupt' });
    await c.next('turn.end');
    expect(s.fakes.described).toEqual([]);
  });
});

describe('giving up', () => {
  it('says why when the device cannot, and says nothing when the visitor declined', async () => {
    s = await startServer(ON);
    const c = await s.session({ vision: true });
    for (const reason of ['no_camera', 'no_detector'] as const) {
      c.send({ type: 'vision.cancel', id: await ask(c), reason });
      expect(await said(c)).toBe(LINES[reason]);
      await c.next('turn.end');
    }
    const id = await ask(c);
    c.send({ type: 'vision.cancel', id: 'other', reason: 'declined' });
    c.send({ type: 'vision.cancel', id, reason: 'because' });
    c.send({ type: 'vision.cancel', id, reason: 'declined' });
    c.send(frame(id));
    expect(await c.next('vision.status')).toMatchObject({ state: 'refused' });
    expect(s.fakes.spoken).toEqual([LINES.no_camera, LINES.no_detector]);
    expect(s.fakes.llmCalls).toEqual([]);
    expect(await outcome('declined')).toBe(1);
  });
});

describe('limits', () => {
  it('per session, with a pause between looks', async () => {
    s = await startServer({ ...ON, VISION_PER_SESSION: '1' });
    const c = await s.session({ vision: true });
    c.send(frame(await ask(c)));
    await c.next('turn.end');
    expect((await c.turn('What do you see?')).find((m) => m.type === 'reply.text.done')).toMatchObject({ text: LINES.session });
    expect(await outcome('limit_session')).toBe(1);
    await s.stop();
    s = await startServer({ ...ON, VISION_GAP_MS: '20000' });
    const d = await s.session({ vision: true });
    d.send(frame(await ask(d)));
    await d.next('turn.end');
    expect((await d.turn('What do you see?')).find((m) => m.type === 'reply.text.done')).toMatchObject({ text: LINES.soon });
    expect(await outcome('limit_gap')).toBe(1);
  });

  it.each([['VISION_PER_DAY', '1', 'limit_day'], ['VISION_PER_IP_PER_HOUR', '1', 'limit_ip']])('%s, checked again when the picture arrives', async (name, value, limit) => {
    s = await startServer({ ...ON, [name]: value });
    const [a, b] = [await s.session({ vision: true }), await s.session({ vision: true })];
    const [one, two] = [await ask(a), await ask(b)];
    a.send(frame(one));
    await a.next('turn.end');
    b.send(frame(two));
    expect(await b.next('vision.status')).toMatchObject({ state: 'refused' });
    expect((await b.turn('Can you see us?')).find((m) => m.type === 'reply.text.done')).toMatchObject({ text: LINES.capped });
    expect(await outcome(limit)).toBe(2);
    expect(s.fakes.described).toHaveLength(1);
  });

  it('past the soft spend cap', async () => {
    s = await startServer({ ...ON, SPEND_SOFT_CAP_FRACTION: '0' });
    const c = await s.session({ vision: true });
    expect((await c.turn('What do you see?')).find((m) => m.type === 'reply.text.done')).toMatchObject({ text: LINES.capped });
    expect(await outcome('limit_spend')).toBe(1);
  });
});

describe('failures end in a fixed line', () => {
  const lookOnce = async (setup: (f: ReturnType<typeof createFakes>) => void, env: Record<string, string> = {}) => {
    const fakes = createFakes();
    setup(fakes);
    s = await startServer({ ...ON, ...env }, fakes);
    const c = await s.session({ vision: true });
    c.send(frame(await ask(c)));
    return { c, text: await said(c) };
  };

  it('an unsafe picture, and none after two', async () => {
    const { c, text } = await lookOnce((f) => (f.picture = async () => ({ unsafe: true, document: false, orders: false })));
    expect(text).toBe(LINES.unsafe);
    await c.next('turn.end');
    c.send(frame(await ask(c)));
    await c.next('turn.end');
    expect((await c.turn('What do you see?')).find((m) => m.type === 'reply.text.done')).toMatchObject({ text: LINES.session });
    expect(await outcome('limit_unsafe')).toBe(1);
    expect(s.fakes.llmCalls).toEqual([]);
  });

  it('a check that fails counts as unsafe', async () => {
    expect((await lookOnce((f) => (f.picture = async () => Promise.reject(new Error('down'))))).text).toBe(LINES.unsafe);
    expect(await outcome('check_failed')).toBe(1);
  });

  it('a describer that fails', async () => {
    expect((await lookOnce((f) => (f.describe = async () => Promise.reject(new Error('down'))))).text).toBe(LINES.failed);
    expect(s.fakes.llmCalls).toEqual([]);
  });

  it('a description Llama Guard refuses or cannot judge', async () => {
    const { text } = await lookOnce((f) => (f.guard = (judged) => (judged.includes('green jacket') ? 'unsafe\nS1' : 'safe')));
    expect(text).toBe(LINES.failed);
    expect(await s.metrics()).toContain('owyn_moderation_total{stage="picture",verdict="unsafe"} 1');
    await s.stop();
    expect((await lookOnce((f) => (f.guard = (judged) => (judged.includes('green jacket') ? new Response('', { status: 500 }) : 'safe')))).text).toBe(LINES.failed);
  });

  it('a reply that guesses about people is stopped before it is shown or spoken', async () => {
    const { text } = await lookOnce((f) => {
      f.reply = async function* () {
        yield 'I see one of you waving hello. There is a young woman in green on the left. ';
      };
    });
    expect(text).toBe(`I see one of you waving hello. ${LINES.guess}`);
    expect(s.fakes.spoken.join(' ')).not.toContain('woman');
  });

  it('does not log which rule a look broke', async () => {
    await lookOnce((f) => (f.guard = (judged) => (judged.includes('Hello there') ? 'unsafe\nS12' : 'safe')));
    expect(s.logs.join('\n')).toContain('output moderated: unsafe');
    expect(s.logs.join('\n')).not.toContain('S12');
  });

  it('an interruption stops the look', async () => {
    const fakes = createFakes();
    fakes.describe = (signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
    s = await startServer(ON, fakes);
    const c = await s.session({ vision: true });
    const id = await ask(c);
    c.send(frame(id));
    await until(() => fakes.described.length);
    c.send({ type: 'interrupt' });
    expect(await c.next('turn.end')).toMatchObject({ reason: 'interrupted' });
    expect(c.messages).toContainEqual({ type: 'vision.status', id, state: 'deleted' });
    expect(fakes.llmCalls).toEqual([]);
    expect(await outcome('interrupted')).toBe(1);
  });
});

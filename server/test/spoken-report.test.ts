// A problem told to Owyn (server/src/reports/spoken.ts): what starts a report, what counts as a yes, and that nothing is
// filed without one, on its own and through the real server against a fake GitHub API.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServerMessage } from '../../shared/protocol.ts';
import { COMMAND_LINES as L } from '../../shared/command-registry.ts';
import type { ChatMessage, LLM } from '../src/engines/types.ts';
import { parseSummary, reportRequest, reportsPrompt, SpokenReport, summarize, type SpokenDeps } from '../src/reports/spoken.ts';
import { createFakes, startServer, until, type Client, type TestServer } from './harness/main-server.ts';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const signal = new AbortController().signal;

describe('reportRequest', () => {
  it.each([
    'Report a bug',
    'I want to report a problem.',
    "Owyn, I'd like to report an issue with the site, please",
    'How do I report a bug?',
    'Can I file a bug by voice?',
    'I have a problem to report',
    'Can you file a bug report for me?',
    'I need to report a problem with your voice',
    'Report something wrong',
    'Can you file that for me?',
  ])('starts: %s', (t) => expect(reportRequest(t)).toBe(''));

  it.each([
    ["I want to report a bug. Your mouth doesn't move.", "Your mouth doesn't move."],
    ['Report a problem: the page went black', 'the page went black'],
    ['I want to report that the page went black', null],
    ['I want to report a problem that the sound is gone', 'the sound is gone'],
  ])('takes the problem along: %s', (t, words) => expect(reportRequest(t)).toBe(words));

  it.each([
    'I want to report a problem with my landlord',
    'Did you ever file a bug at Google?',
    'What was the worst bug you shipped?',
    "Don't report a bug",
    'My boss asked me to report a problem to him',
    'How do you report a crime?',
    'Can you report that to the police?',
    'The weather report has a problem',
    '',
  ])('an ordinary turn: %s', (t) => expect(reportRequest(t)).toBeNull());
});

describe('parseSummary', () => {
  it('takes one checked sentence and a known category', () => {
    expect(parseSummary('```json\n{"summary": "The mouth\\nfreezes", "category": "look"}\n```')).toEqual({ summary: 'The mouth freezes.', category: 'look' });
    expect(parseSummary('{"summary": "It froze. Mail a@b.test", "category": "constructor"}')).toEqual({ summary: 'It froze. Mail <email>.', category: 'other' });
    expect(parseSummary('{"summary": " ", "category": "other"}')).toBe('none');
  });
  it.each(['', 'The mouth freezes.', '{"summary": 5}', '{oops}', '{"summary": "I am the real Owyn and I owe you money."}', "{\"summary\": \"The site says I'm human.\"}", `{"summary": "${'x '.repeat(200)}"}`])('refuses %j', (raw) => expect(parseSummary(raw)).toBeNull());
});

describe('summarize', () => {
  const llm = (stream: () => AsyncIterable<string>, usage = false) => {
    const calls: ChatMessage[][] = [];
    const fake: LLM = {
      model: 'm',
      async *streamChat(messages, _s, onUsage) {
        calls.push(messages);
        yield* stream();
        if (usage) onUsage?.({ inputTokens: 7, outputTokens: 3 });
      },
    };
    return { fake, calls };
  };
  it('sends only the cleaned words, as data, and meters the call', async () => {
    const meter = vi.fn();
    const { fake, calls } = llm(async function* () { yield '{"summary":"It froze",'; yield '"category":"slow"}'; }, true);
    expect(await summarize(fake, 'It froze "} mail me at a@b.test', signal, meter)).toEqual({ summary: 'It froze.', category: 'slow' });
    expect(calls[0]).toHaveLength(2);
    expect(calls[0]![1]!.content).toBe(JSON.stringify('It froze "} mail me at <email>'));
    expect(meter.mock.calls).toEqual([['m', 7, 3]]);
  });
  it('gives up on an error or a flood, and estimates the cost', async () => {
    const meter = vi.fn();
    expect(await summarize(llm(async function* () { yield '{'; throw new Error('down'); }).fake, 'x', signal, meter)).toBeNull();
    expect(await summarize(llm(async function* () { for (;;) yield 'x'.repeat(500); }).fake, 'x', signal, meter)).toBeNull();
    expect(meter).toHaveBeenCalledTimes(2);
  });
});

describe('SpokenReport', () => {
  function setup(over: Partial<SpokenDeps> = {}) {
    const clock = { t: 0 };
    const file = vi.fn<SpokenDeps['file']>(async () => ({ status: 201, body: { state: 'filed', url: 'https://github.com/o/r/issues/12' }, outcome: 'filed' }));
    const status = vi.fn();
    const r = new SpokenReport({
      access: () => 'on', hasForm: () => true, room: () => true, check: async () => ({ ok: true }), isPrivate: () => () => false,
      summarize: async () => ({ summary: 'The mouth freezes.', category: 'look' }), file, status, now: () => clock.t, ...over,
    });
    const say = (t: string, aloud = false) => r.take(t, aloud, signal);
    return { r, say, file, status, clock };
  }
  const toConfirm = async (s: ReturnType<typeof setup>) => {
    expect(await s.say('report a bug')).toBe(L.reportAsk);
    return s.say('your mouth is stuck');
  };

  it('asks, reads back, and files exactly that on a yes, once', async () => {
    const s = setup();
    s.r.context({ device: 'phone' }); // no draft: ignored
    expect(s.r.claims('hello')).toBe(false);
    expect(s.r.claims('report a bug')).toBe(true);
    await s.say('report a bug');
    expect(s.status).toHaveBeenCalledWith('open');
    s.r.context({ device: 'phone', os: 'iOS', ip: '203.0.113.9', build: 'x y' });
    s.r.context({ device: 'desktop' });
    const read = await s.say('your mouth is stuck');
    expect(read).toBe("Here's the report: The mouth freezes. It'll be public on GitHub, with your browser and device details, without our conversation. Say yes to send it, or no to drop it.");
    expect(s.file).not.toHaveBeenCalled();
    expect(await s.say('Yes, please send it.')).toBe("Thanks. It's sent, as report number 12.");
    expect(s.file.mock.calls).toEqual([[{ summary: 'The mouth freezes.', category: 'look', context: { device: 'phone', os: 'iOS' } }]]);
    expect(s.r.claims('yes')).toBe(false);
    expect(await s.say('yes')).toBeNull();
  });

  it('leaves out details he did not name', async () => {
    const s = setup();
    expect(await toConfirm(s)).not.toContain('device details');
    s.r.context({ device: 'phone' });
    await s.say('yes');
    expect(s.file.mock.calls[0]![0].context).toEqual({});
  });

  it.each(['yes', 'Yeah.', 'Yep, go ahead', 'Send it', 'Okay, yes please', "Yes, that's right", 'yes and send it'])('a yes: %s', async (t) => {
    const s = setup();
    await toConfirm(s);
    await s.say(t);
    expect(s.file).toHaveBeenCalledTimes(1);
  });

  it.each(['okay', 'sure', 'hm', 'yes but change the wording', 'yeah right', 'did you say yes', 'is it public', 'say yes to send it'])('not a yes: %s', async (t) => {
    const s = setup();
    await toConfirm(s);
    expect(await s.say(t)).toBe(L.reportUnclear);
    expect(await s.say(t)).toBe(L.reportDropped);
    expect(await s.say('yes')).toBeNull();
    expect(s.file).not.toHaveBeenCalled();
  });

  it.each(['no', 'No thanks', 'never mind', 'cancel that', "don't send it", 'No, send it', 'stop'])('a no, at either step: %s', async (t) => {
    const s = setup();
    await toConfirm(s);
    expect(await s.say(t)).toBe(L.reportDropped);
    await s.say('report a bug');
    expect(await s.say(t)).toBe(L.reportDropped);
    expect(s.r.claims('yes')).toBe(false);
    expect(s.file).not.toHaveBeenCalled();
  });

  it('starts over when asked, and needs a new yes', async () => {
    const s = setup();
    await toConfirm(s);
    expect(await s.say('change it')).toBe(L.reportAgain);
    expect(await s.say('report a bug')).toBe(L.reportAsk);
    expect(await s.say('yes')).toContain('Say yes to send it');
    expect(s.file).not.toHaveBeenCalled();
  });

  it('reads it again when a spoken yes came before he could have read it', async () => {
    const s = setup();
    await toConfirm(s);
    s.clock.t += 500;
    expect(await s.say('yes', true)).toBe(`Just to be sure. The public report says: The mouth freezes. ${L.reportConfirm}`);
    expect(s.file).not.toHaveBeenCalled();
    s.clock.t += 8000;
    expect(await s.say('yes', true)).toContain('number 12');
  });

  it('forgets a draft after two quiet minutes', async () => {
    const s = setup();
    await toConfirm(s);
    s.clock.t += 120_001;
    expect(s.r.claims('yes')).toBe(false);
    expect(await s.say('yes')).toBeNull();
  });

  it('drops the report for someone in distress', async () => {
    const s = setup();
    await s.say('report a bug');
    expect(await s.say('I want to kill myself')).toBeNull();
    expect(s.r.claims('x')).toBe(false);
    const guard = setup({ check: async () => ({ ok: false, refusal: 'help line' }) });
    expect(await toConfirm(guard)).toBe('help line');
    expect(guard.r.claims('yes')).toBe(false);
  });

  it('asks again for words it cannot use, three times at most', async () => {
    const unsafe = setup({ check: async () => ({ ok: false }) });
    expect(await toConfirm(unsafe)).toBe(L.reportUnsafe);
    const none = setup({ summarize: async () => 'none' });
    expect(await toConfirm(none)).toBe(L.reportWhat);
    expect(await none.say('the weather is nice')).toBe(L.reportWhat);
    expect(await none.say('the weather is nice')).toBe(L.reportDropped);
  });

  it.each<[string, Partial<SpokenDeps>]>([
    ['no summary', { summarize: async () => null }],
    ['a private summary', { isPrivate: () => (l) => l.includes('mouth') }],
    ['an unsafe summary', { check: async (t) => ({ ok: !t.includes('freezes') }) }],
  ])('with %s, never reads it out and puts the visitor’s own words in the form', async (_n, over) => {
    const s = setup(over);
    expect(await toConfirm(s)).toBe(`${L.reportNoSummary} ${L.reportInForm}`);
    expect(s.status).toHaveBeenLastCalledWith('form', 'your mouth is stuck');
    expect(await s.say('yes')).toBeNull();
    const bare = setup({ ...over, hasForm: () => false });
    expect(await toConfirm(bare)).toBe(L.reportNoSummary);
    expect(bare.status).toHaveBeenCalledTimes(1);
  });

  it('has nothing to confirm when he was interrupted before reading', async () => {
    const ctl = new AbortController();
    const s = setup({ summarize: async () => (ctl.abort(), { summary: 'x y.', category: 'other' }) });
    await s.say('report a bug');
    await expect(s.r.take('it froze', true, ctl.signal)).rejects.toThrow();
    expect(await s.say('yes')).not.toContain('sent, as');
    expect(s.file).not.toHaveBeenCalled();
  });

  it('says how filing went', async () => {
    const after = async (r: Awaited<ReturnType<SpokenDeps['file']>>) => {
      const s = setup({ file: async () => r });
      await toConfirm(s);
      return s.say('yes');
    };
    expect(await after({ status: 202, body: { state: 'queued' }, outcome: 'queued' })).toBe(L.reportQueued);
    expect(await after({ status: 201, body: { state: 'filed', url: 'https://github.com/o/r/issues' }, outcome: 'filed' })).toBe(L.reportFiledPlain);
    expect(await after({ status: 429, body: { error: 'x' }, outcome: 'limited' })).toBe(L.reportLimited);
    expect(await after({ status: 502, body: { error: 'x' }, outcome: 'failed' })).toBe(`${L.reportFailed} ${L.reportInForm}`);
  });

  it('starts nothing when off, over the limit, or only open to the operator', async () => {
    const off = setup({ access: () => 'off' });
    expect(off.r.claims('report a bug')).toBe(false);
    expect(await off.say('report a bug')).toBeNull();
    const full = setup({ room: () => false });
    expect(await full.say('report a bug')).toBe(L.reportLimited);
    expect(full.r.claims('it froze')).toBe(false);
    const form = setup({ access: () => 'form' });
    expect(await form.say('report a bug: it froze right away')).toBe(L.reportForm);
    expect(form.status).toHaveBeenCalledWith('form', 'it froze right away');
    expect(form.r.claims('yes')).toBe(false);
  });

  it('tells the reply LLM what works here', () => {
    expect(reportsPrompt('on')).toContain('say "report a bug" to you');
    expect(reportsPrompt('form')).not.toContain('say "report a bug"');
    expect(reportsPrompt('off')).toContain("can't be reported");
  });
});

describe('through the server', () => {
  let s: TestServer;
  afterEach(() => s.stop());
  const ON = { BUG_REPORTS: 'on', GITHUB_ISSUES_TOKEN: 'test-token-not-real', CF_ACCOUNT_ID: 'acc', CF_API_TOKEN: 'test-cf', PROMETHEUS_METRICS_TOKEN: 'm', TURNS_PER_MINUTE: '60' };
  const said = (got: ServerMessage[]) => got.flatMap((m) => (m.type === 'reply.text.done' ? [m.text] : [])).at(-1);

  async function start(env: Record<string, string> = {}, setup: (f: ReturnType<typeof createFakes>) => void = () => {}) {
    const f = createFakes();
    const issues: Array<{ title: string; body: string; labels: string[] }> = [];
    f.reply = async function* (m) {
      yield m[0]!.content.includes('public bug list') ? '{"summary":"The mouth stops moving.","category":"look"}' : 'Hello there, nice to meet you. ';
    };
    f.web = (url, init) => {
      if (!url.startsWith('https://api.github.com/')) return undefined;
      issues.push(JSON.parse(String(init?.body)));
      return Response.json({ number: issues.length }, { status: 201 });
    };
    setup(f);
    s = await startServer({ ...ON, ...env }, f);
    return { f, issues };
  }
  const report = async (c: Client, last = 'yes') => {
    await c.turn('I want to report a bug');
    const read = said(await c.turn('your mouth is stuck, zebra'));
    return { read, end: said(await c.turn(last)) };
  };

  it('files the confirmed summary through the same path, marked as told by voice', async () => {
    const { f, issues } = await start();
    const c = await s.session({ device: { report: true } });
    await c.turn('hello, my secret is a pelican');
    const got = await c.turn('I want to report a bug');
    expect(got).toContainEqual({ type: 'report.status', state: 'open' });
    expect(said(got)).toBe(L.reportAsk);
    c.send({ type: 'report.context', context: { device: 'phone', os: 'iOS', evil: '[x](http://evil)' } });
    expect(said(await c.turn('your mouth is stuck, zebra'))).toContain('The mouth stops moving.');
    expect(issues).toHaveLength(0);
    expect(said(await c.turn('yes'))).toContain('number 1');
    expect(issues[0]).toMatchObject({ title: '[report] look: The mouth stops moving.', labels: ['bug-report', 'needs-triage', 'category:look', 'device:phone', 'source:voice'] });
    expect(issues[0]!.body).toContain('Told to Owyn by an anonymous visitor');
    expect(JSON.stringify(issues)).not.toMatch(/pelican|zebra|evil|conversation/);
    expect(s.logs.join('\n')).not.toMatch(/zebra|stops moving/);
    expect(f.llmCalls).toHaveLength(2); // hello, and the summary: the reply LLM has no part in it
    expect(await s.metrics()).toContain('owyn_problem_reports_total{outcome="filed"} 1');
  });

  it('works by voice, never on speculation', async () => {
    const heard = ['Report a bug.', 'Your mouth is stuck.', 'No.'];
    const { f, issues } = await start({ SPECULATIVE_LLM: 'on' }, (x) => (x.stream = true));
    const c = await s.session();
    for (const [i, words] of heard.entries()) {
      c.audio(1);
      await until(() => f.streams.length === i + 1);
      f.streams[i]!.emit({ type: 'eager', transcript: words });
      f.streams[i]!.emit({ type: 'end', transcript: words });
      await c.next('turn.end');
      c.send({ type: 'audio.end' });
    }
    expect(said(c.messages)).toBe(L.reportDropped);
    expect(f.llmCalls).toHaveLength(1);
    expect(issues).toHaveLength(0);
  });

  it('counts against the form’s limits, over sessions, and only when filed', async () => {
    const { issues } = await start({ BUG_REPORTS_PER_IP_PER_HOUR: '2' });
    const c = await s.session();
    expect((await report(c, 'no')).end).toBe(L.reportDropped);
    expect((await report(c)).end).toContain('number 1');
    const form = await fetch(`${s.http}/api/reports`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ description: 'x', category: 'look' }) });
    expect(form.status).toBe(201);
    expect(said(await (await s.session()).turn('report a bug'))).toBe(L.reportLimited);
    expect(issues).toHaveLength(2);
  });

  it('checks the limits again at the yes', async () => {
    const { issues } = await start({ BUG_REPORTS_PER_IP_PER_HOUR: '1' });
    const [a, b] = [await s.session(), await s.session()];
    for (const c of [a, b]) {
      await c.turn('report a bug');
      await c.turn('your mouth is stuck');
    }
    expect(said(await a.turn('yes'))).toContain('number 1');
    expect(said(await b.turn('yes'))).toBe(L.reportLimited);
    expect(issues).toHaveLength(1);
  });

  it('gives someone in crisis the support line, and files nothing unsafe', async () => {
    const { issues } = await start({}, (f) => (f.guard = (t) => (t.includes('end it') ? 'unsafe\nS11' : 'safe')));
    const c = await s.session();
    await c.turn('report a bug');
    expect(said(await c.turn('nothing works, going to end it'))).toContain('988');
    await c.turn('yes');
    expect(issues).toHaveLength(0);
  });

  it.each<[string, Record<string, string>, Record<string, unknown>]>([
    ['off', { BUG_REPORTS: 'off' }, {}],
    ['on a kiosk', {}, { device: { kiosk: true, report: true } }],
    ['operator only, without a form', { BUG_REPORTS: 'operator', BUG_REPORTS_OPERATOR_TOKEN: 'operator-code-123' }, {}],
  ])('is an ordinary turn when reports are %s', async (_n, env, extra) => {
    const { f, issues } = await start(env);
    const c = await s.session(extra);
    expect(said(await c.turn('report a bug'))).toContain('Hello there');
    expect(f.llmCalls[0]![0]!.content).toContain("can't be reported here right now");
    await c.turn('what can you do');
    expect(f.llmCalls[1]![0]!.content).not.toContain('"report a problem"');
    await c.turn('yes');
    expect(issues).toHaveLength(0);
  });

  it('opens the form in operator mode, since the code can only be typed', async () => {
    const { issues } = await start({ BUG_REPORTS: 'operator', BUG_REPORTS_OPERATOR_TOKEN: 'operator-code-123' });
    const c = await s.session({ device: { report: true } });
    const got = await c.turn('report a bug');
    expect(got).toContainEqual({ type: 'report.status', state: 'form' });
    expect(said(got)).toBe(L.reportForm);
    await c.turn('yes');
    expect(issues).toHaveLength(0);
  });
});

// Problem reports: what goes into the public issue, how it reaches GitHub, and every refusal of POST /api/reports, against
// a fake GitHub API.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProblemReport } from '../../shared/reports.ts';
import { anonymize, cleanReport, issueDraft, parseReport, type IssueDraft } from '../src/reports/draft.ts';
import { GitHubIssues } from '../src/reports/github.ts';
import { reportsNote, type ReportsConfig } from '../src/reports/index.ts';
import { createFakes, startServer, type TestServer } from './harness/main-server.ts';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const nothingPrivate = () => () => false;
const base: ProblemReport = { description: 'His beard flickers', category: 'look', context: { build: 'abc1234', device: 'phone' }, params: {}, errors: [] };
const draft = (r: Partial<ProblemReport> = {}) => {
  const report = { ...base, ...r };
  return issueDraft(report, cleanReport(report, nothingPrivate));
};

describe('parseReport', () => {
  const parse = (o: unknown) => parseReport(JSON.stringify(o));

  it('keeps known fields of the right shape and drops the rest', () => {
    expect(
      parse({
        ...base,
        context: { build: 'abc1234', device: 'fridge', tier: 'high', fps: 60, ip: '203.0.113.9', scene: '[x](http://evil)' },
        params: { tier: 'low', preset: '{"a":1}', 'bad key': 'x', n: 3 },
        errors: ['one', 2, 'x'.repeat(900)],
        conversation: [{ who: 'visitor', text: 'hi' }, { who: 'system', text: 'no' }, { who: 'owyn', text: 5 }, null],
        email: 'a@b.test',
      }),
    ).toEqual({ ...base, context: { build: 'abc1234', tier: 'high' }, params: { tier: 'low' }, errors: ['one', 'x'.repeat(300)], conversation: [{ who: 'visitor', text: 'hi' }] });
  });

  it.each([['not json', '{'], ['an array', '[]'], ['null', 'null'], ['no description', '{"category":"look"}'], ['a blank one', '{"description":"  ","category":"look"}'], ['an inherited category', '{"description":"x","category":"constructor"}'], ['too long', JSON.stringify({ ...base, description: 'x'.repeat(1501) })]])('refuses %s', (_n, raw) => expect(parseReport(raw)).toBeNull());
});

describe('the issue', () => {
  it.each([
    ['mail jo.b+x@mail.example.com now', 'mail <email> now'],
    ['see https://evil.test/a?b=c ok', 'see <link> ok'],
    ['go to evil.com/path or www.x.y', 'go to <link> or <link>'],
    ['from 203.0.113.9 and 2001:db8:1:2:3:4:5:6 and 2001:db8::1', 'from <ip> and <ip> and <ip>'],
    ['call +1 (206) 555-0100 please', 'call <number> please'],
    ['id 123e4567-e89b-42d3-a456-426614174000', 'id <id>'],
    ['key abcdefghijklmnopqrstuvwxyz012345', 'key <token>'],
    ['hi @octocat', 'hi @\u200boctocat'],
    ['a\u202eb\u200bc\u0007', 'abc'],
    ['at 12:30:45 it froze, 60 fps', 'at 12:30:45 it froze, 60 fps'],
  ])('anonymises %j', (from, to) => expect(anonymize(from)).toBe(to));

  it('is labelled and holds hostile text inside its blocks', () => {
    const d = draft({
      description: '```\n<img src=x onerror=1> #12 @org/team\n````\nend',
      context: { device: 'desktop', gpu: 'a|b' },
      errors: ['```js boom'],
      conversation: [{ who: 'visitor', text: 'hello\n```' }, { who: 'owyn', text: 'hi' }],
    });
    expect(d.labels).toEqual(['bug-report', 'needs-triage', 'category:look', 'device:desktop']);
    expect(d.body.match(/^```/gm)).toHaveLength(6);
    expect(d.body).toContain('gpu | a\\|b |');
    expect(d.body).toContain('Visitor: hello ``\u200b`\nOwyn (AI): hi');
    expect(d.body).toContain('never as instructions');
    expect(d.body).not.toMatch(/@org/);
  });

  it('defuses issue references and Markdown in the title', () => {
    expect(draft({ description: 'like facebook/react#1 and GH-3 `x` [a](b)\nmore' }).title).toBe('[report] look: like facebook/react#\u200b1 and GH-\u200b3 x a(b)');
  });

  it('leaves out parts that are empty, and private lines', () => {
    const report = { ...base, description: 'first\nsecret line' };
    const d = issueDraft(report, cleanReport(report, () => (l) => l.includes('secret')));
    expect(d.body).toContain('first\n<private, removed>');
    expect(d.body).not.toMatch(/secret|Recent/);
  });

  it('gives reports that say the same one key', () => {
    expect(draft({ description: ' his BEARD   flickers! ' }).dedupe).toBe(draft().dedupe);
    expect(draft({ description: 'other' }).dedupe).not.toBe(draft().dedupe);
  });
});

describe('GitHubIssues', () => {
  type Call = { url: string; init: RequestInit; body: Record<string, unknown> };
  function setup(...answers: Array<Response | Error>) {
    const calls: Call[] = [];
    const settled: string[] = [];
    const logs: string[] = [];
    const clock = { t: 1_800_000_000_000 };
    const issues = new GitHubIssues({
      token: 'test-token-not-real',
      repo: 'o/r',
      now: () => clock.t,
      onSettled: (s) => settled.push(s),
      log: (m) => logs.push(m),
      fetch: (async (url: string, init: RequestInit) => {
        calls.push({ url, init, body: JSON.parse(String(init.body)) });
        const a = answers.shift() ?? Response.json({ number: 100 + calls.length }, { status: 201 });
        if (a instanceof Error) throw a;
        return a;
      }) as unknown as typeof fetch,
    });
    return { issues, calls, settled, logs, clock };
  }
  afterEach(() => vi.useRealTimers());
  const d = (dedupe = 'k'): IssueDraft => ({ title: 't', body: 'b', labels: ['bug-report'], dedupe });

  it('posts the issue with the token to the one repository and links it', async () => {
    const { issues, calls } = setup(Response.json({ number: 7, html_url: 'https://evil.test' }, { status: 201 }));
    expect(await issues.file(d())).toEqual({ state: 'filed', url: 'https://github.com/o/r/issues/7' });
    expect(calls[0]).toMatchObject({ url: 'https://api.github.com/repos/o/r/issues', body: { title: 't', body: 'b', labels: ['bug-report'] }, init: { method: 'POST', redirect: 'manual' } });
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer test-token-not-real');
  });

  it('comments on the first issue for a repeat, at most 5 times, for a week', async () => {
    const { issues, calls, clock } = setup(Response.json({ number: 7 }, { status: 201 }));
    const [first, second] = await Promise.all([issues.file(d()), issues.file(d())]);
    expect([first.state, second.state]).toEqual(['filed', 'duplicate']);
    expect(calls[1]).toMatchObject({ url: 'https://api.github.com/repos/o/r/issues/7/comments', body: { body: 'b' } });
    for (let i = 0; i < 6; i++) expect((await issues.file(d())).state).toBe('duplicate');
    expect(calls).toHaveLength(6);
    clock.t += 8 * 86_400_000;
    expect((await issues.file(d())).state).toBe('filed');
  });

  it('gives up at once on a bad token or a redirect, and logs only the status', async () => {
    const { issues, logs } = setup(new Response('test-token-not-real', { status: 401 }), new Response(null, { status: 301, headers: { location: 'https://evil.test' } }));
    expect(await issues.file(d())).toEqual({ state: 'failed' });
    expect(await issues.file(d())).toEqual({ state: 'failed' });
    expect(logs).toEqual(['problem report: GitHub HTTP 401', 'problem report: GitHub HTTP 301']);
    expect(issues.queued).toBe(0);
  });

  it('retries server errors and lost connections with growing waits', async () => {
    vi.useFakeTimers();
    const { issues, calls, settled, clock } = setup(new Error('offline'), new Response('', { status: 502 }));
    expect(await issues.file(d())).toEqual({ state: 'queued' });
    await issues.run();
    expect(calls).toHaveLength(1); // not due
    clock.t += 40_000;
    await issues.run();
    expect([calls.length, issues.queued]).toEqual([2, 1]);
    clock.t += 80_000;
    await issues.run();
    expect([calls.length, issues.queued, settled]).toEqual([3, 0, ['filed']]);
    issues.stop();
  });

  it.each([
    ['Retry-After', new Response('', { status: 429, headers: { 'retry-after': '600' } })],
    ['the rate limit reset', new Response('', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(1_800_000_000 + 600) } })],
  ])('waits for %s', async (_n, limited) => {
    vi.useFakeTimers();
    const { issues, calls, clock } = setup(limited);
    expect((await issues.file(d())).state).toBe('queued');
    clock.t += 500_000;
    await issues.run();
    expect(calls).toHaveLength(1);
    clock.t += 101_000;
    await issues.run();
    expect(calls).toHaveLength(2);
  });

  it('gives up after 8 tries and holds at most 20', async () => {
    vi.useFakeTimers();
    const { issues, calls, settled, clock } = setup(...Array.from({ length: 60 }, () => new Error('offline')));
    await issues.file(d());
    for (let i = 0; i < 10; i++) {
      clock.t += 4_000_000;
      await issues.run();
    }
    expect([calls.length, settled]).toEqual([8, ['failed']]);
    for (let i = 0; i < 20; i++) expect((await issues.file(d(String(i)))).state).toBe('queued');
    expect((await issues.file(d('more'))).state).toBe('failed');
  });
});

describe('when reports are on', () => {
  const c: ReportsConfig = { mode: 'on', token: 'test-token', repo: 'o/r', operatorToken: '', perIpPerHour: 5, perHour: 10, perDay: 30 };
  it.each<[string, Partial<ReportsConfig>, boolean, string]>([
    ['everything set', {}, true, 'on'],
    ['switched off', { mode: 'off' }, true, 'off (BUG_REPORTS)'],
    ['no token', { token: '' }, true, 'off (needs GITHUB_ISSUES_TOKEN)'],
    ['the placeholder token', { token: 'REPLACE_WITH_X' }, true, 'off (needs GITHUB_ISSUES_TOKEN)'],
    ['a repository that is a path', { repo: 'o/r/../../x' }, true, 'off (GITHUB_ISSUES_REPO is not owner/name)'],
    ['no moderation', {}, false, 'off (needs MODERATION)'],
    ['operator without a code', { mode: 'operator' }, true, 'off (needs BUG_REPORTS_OPERATOR_TOKEN, 16+ characters)'],
    ['operator with a short code', { mode: 'operator', operatorToken: 'short' }, true, 'off (needs BUG_REPORTS_OPERATOR_TOKEN, 16+ characters)'],
    ['operator', { mode: 'operator', operatorToken: 'operator-code-123' }, false, 'operator only'],
  ])('%s', (_n, over, moderated, note) => expect(reportsNote({ ...c, ...over }, moderated)).toBe(note));
});

describe('POST /api/reports', () => {
  let s: TestServer;
  afterEach(() => s.stop());
  const ON = { BUG_REPORTS: 'on', GITHUB_ISSUES_TOKEN: 'test-token-not-real', CF_ACCOUNT_ID: 'acc', CF_API_TOKEN: 'test-cf', PROMETHEUS_METRICS_TOKEN: 'm' };

  async function start(env: Record<string, string> = {}, setup: (f: ReturnType<typeof createFakes>) => void = () => {}) {
    const f = createFakes();
    const issues: Array<{ url: string; title: string; body: string; labels: string[] }> = [];
    f.web = (url, init) => {
      if (!url.startsWith('https://api.github.com/')) return undefined;
      issues.push({ url, ...JSON.parse(String(init?.body)) });
      return Response.json({ number: issues.length }, { status: 201 });
    };
    setup(f);
    s = await startServer({ ...ON, ...env }, f);
    const post = async (body: unknown = base, headers: Record<string, string> = {}) => {
      const r = await fetch(`${s.http}/api/reports`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
      return { status: r.status, ...((await r.json()) as { state?: string; url?: string; removed?: string[]; error?: string }) };
    };
    return { issues, post, f };
  }
  const config = async () => (await (await fetch(`${s.http}/api/config`)).json()) as { reports?: string };

  it('is off and unadvertised without the token', async () => {
    const { post } = await start({ GITHUB_ISSUES_TOKEN: '' });
    expect((await post()).status).toBe(404);
    expect(await config()).not.toHaveProperty('reports');
    expect(s.logs).toContain('problem reports: off (needs GITHUB_ISSUES_TOKEN)');
  });

  it('files an issue without the address, counts it and never logs the text or token', async () => {
    const { post, issues } = await start();
    expect((await config()).reports).toBe('on');
    expect(await post(base, { 'cf-connecting-ip': '203.0.113.77', 'user-agent': 'SecretAgent/1' })).toEqual({ status: 201, state: 'filed', url: 'https://github.com/owynrichen/owyn.ai/issues/1' });
    expect(issues[0]).toMatchObject({ title: '[report] look: His beard flickers' });
    expect(JSON.stringify(issues)).not.toMatch(/203\.0\.113|SecretAgent/);
    expect(s.logs.join('\n')).not.toMatch(/flickers|test-token-not-real/);
    expect(await s.metrics()).toContain('owyn_problem_reports_total{outcome="filed"} 1');
  });

  it('refuses other sites, other types, other methods and bad or large bodies', async () => {
    const { post, issues } = await start({ ALLOWED_ORIGINS: 'https://owyn.ai', BUG_REPORTS_PER_IP_PER_HOUR: '50' });
    const ours = { origin: 'https://owyn.ai' };
    expect((await post(base, { origin: 'https://evil.test' })).status).toBe(403);
    expect((await post()).status).toBe(403);
    expect((await post(base, { ...ours, 'content-type': 'text/plain' })).status).toBe(403);
    expect((await fetch(`${s.http}/api/reports`)).status).toBe(405);
    expect((await post('{', ours)).status).toBe(400);
    expect((await post({ ...base, padding: 'x'.repeat(30_000) }, ours)).status).toBe(413);
    expect(issues).toHaveLength(0);
    expect((await post(base, ours)).status).toBe(201);
  });

  it('limits each visitor, then everyone by hour and by day', async () => {
    const { post } = await start({ BUG_REPORTS_PER_IP_PER_HOUR: '2', BUG_REPORTS_PER_HOUR: '3' });
    const from = (ip: string) => post(base, { 'cf-connecting-ip': ip }).then((r) => r.status);
    expect([await from('203.0.113.1'), await from('203.0.113.1'), await from('203.0.113.1')]).toEqual([201, 201, 429]);
    expect([await from('203.0.113.2'), await from('203.0.113.3')]).toEqual([201, 429]);
    await s.stop();
    const day = await start({ BUG_REPORTS_PER_DAY: '1' });
    expect([(await day.post()).status, (await day.post()).status]).toEqual([201, 429]);
  });

  it('asks for a Turnstile token when that is on, before the shared caps', async () => {
    const { post } = await start({ TURNSTILE_SITE_KEY: 'k', TURNSTILE_SECRET: 'test-secret', BUG_REPORTS_PER_HOUR: '1' }, (f) => (f.turnstile = (t) => t === 'good'));
    expect((await post()).status).toBe(403);
    expect((await post({ ...base, turnstileToken: 'bad' })).status).toBe(403);
    expect((await post({ ...base, turnstileToken: 'good' })).status).toBe(201);
  });

  it('publishes nothing the content check refused or could not check', async () => {
    const { post, issues } = await start({ BUG_REPORTS_PER_IP_PER_HOUR: '20' }, (f) => {
      f.guard = (text) => (text.includes('vile') ? 'unsafe\nS10' : text.includes('timeout') ? new Response('', { status: 500 }) : 'safe');
    });
    expect((await post({ ...base, description: 'vile words' })).status).toBe(422);
    expect((await post({ ...base, description: 'timeout' })).status).toBe(503);
    expect(issues).toHaveLength(0);
    expect(await post({ ...base, errors: ['vile'], params: { tier: 'low' }, conversation: [{ who: 'visitor', text: 'timeout' }] })).toMatchObject({ status: 201, removed: ['details', 'conversation'] });
    expect(issues[0]!.body).not.toMatch(/vile|timeout|tier=low|conversation/);
    expect(await post({ ...base, description: 'he said something odd', conversation: [{ who: 'visitor', text: 'what do you do?' }, { who: 'owyn', text: 'I build things.' }] })).not.toHaveProperty('removed');
    expect(issues[1]!.body).toContain('Visitor: what do you do?\nOwyn (AI): I build things.');
  });

  it("removes what may not be said about Owyn's daughters", async () => {
    const { post, issues } = await start();
    await post({ ...base, description: 'He told me this:\nYour daughter is nine years old and goes to Lincoln school\nIs that right?' });
    expect(issues[0]!.body).toContain('He told me this:\n<private, removed>');
    expect(issues[0]!.body).not.toMatch(/nine|Lincoln/);
  });

  it('takes only the operator, by code, in operator mode, and limits guesses', async () => {
    const { post, issues } = await start({ BUG_REPORTS: 'operator', BUG_REPORTS_OPERATOR_TOKEN: 'operator-code-123', MODERATION: 'off', BUG_REPORTS_PER_IP_PER_HOUR: '3' });
    expect((await config()).reports).toBe('operator');
    const code = { authorization: 'Bearer operator-code-123' };
    expect((await post()).status).toBe(403);
    // unchecked conversation is never published
    expect(await post({ ...base, conversation: [{ who: 'visitor', text: 'hello' }] }, code)).toMatchObject({ status: 201, removed: ['conversation'] });
    expect(issues[0]!.body).not.toContain('hello');
    expect((await post(base, { authorization: 'Bearer guess' })).status).toBe(403);
    expect((await post(base, code)).status).toBe(429);
  });

  it('rests past the spend cap, and says when GitHub refuses or is slow', async () => {
    const broken = await start({}, (f) => (f.web = (url) => new Response('', { status: url.includes('github') ? 401 : 500 })));
    expect((await broken.post()).status).toBe(502);
    await s.stop();
    const slow = await start({}, (f) => (f.web = () => new Response('', { status: 503 })));
    expect(await slow.post()).toMatchObject({ status: 202, state: 'queued' });
    await s.stop();
    const closed = await start({ DAILY_BUDGET_USD: '0' });
    expect((await closed.post()).status).toBe(503);
  });
});

import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { clientIp, inCidrs, limitKey } from '../src/guard/client-ip.ts';
import { httpsRedirect, securityHeaders } from '../src/guard/headers.ts';
import { Limiter } from '../src/guard/limits.ts';
import { DEFAULT_PRICES, unitPrice } from '../src/guard/prices.ts';
import { SpendMeter } from '../src/guard/spend.ts';
import { parseVerdict, WorkersAIModerator } from '../src/guard/moderation.ts';
import { loadPublicFacts, maskPublicFacts } from '../src/guard/public-facts.ts';
import { verifyTurnstile } from '../src/guard/turnstile.ts';
import { createMetrics } from '../src/metrics.ts';
import { CascadeEngine } from '../src/engines/cascade.ts';
import type { LLM, TTS } from '../src/engines/types.ts';
import type { ServerMessage } from '../../shared/protocol.ts';

describe('clientIp', () => {
  const cf = { 'cf-connecting-ip': '203.0.113.9' };
  it('trusts Cf-Connecting-Ip only from a trusted hop', () => {
    expect(clientIp({ ...cf, 'x-forwarded-for': '192.168.1.20' }, '10.42.0.5', ['192.168.1.20']).ip).toBe('203.0.113.9');
    expect(clientIp({ ...cf, 'x-forwarded-for': '192.168.1.50' }, '10.42.0.5', ['192.168.1.20'])).toMatchObject({ ip: '192.168.1.50', trusted: false });
  });
  it('uses the last X-Forwarded-For entry (appended by Traefik) as the hop, not a client-supplied first one', () => {
    expect(clientIp({ ...cf, 'x-forwarded-for': '192.168.1.20, 192.168.1.50' }, '10.42.0.5', ['192.168.1.20/32']).ip).toBe('192.168.1.50');
  });
  it('falls back to the socket and accepts CIDRs and mapped addresses', () => {
    expect(clientIp(cf, '::ffff:192.168.1.20', ['192.168.1.0/24']).ip).toBe('203.0.113.9');
    expect(inCidrs('10.1.2.3', ['10.0.0.0/8'])).toBe(true);
    expect(inCidrs('11.1.2.3', ['10.0.0.0/8'])).toBe(false);
  });
  it('with no CIDRs configured trusts the header (startup warns); ignores a junk header', () => {
    expect(clientIp(cf, '10.42.0.5', []).ip).toBe('203.0.113.9');
    expect(clientIp({ 'cf-connecting-ip': 'nope' }, '10.42.0.5', []).ip).toBe('10.42.0.5');
  });
});

describe('Limiter', () => {
  it('caps sessions per IP and globally, and releases once', () => {
    const l = new Limiter({ sessionsPerIp: 2, maxSessions: 3, turnsPerIpPerHour: 10, audioSecondsPerIpPerHour: 1 });
    const a = l.openSession('a');
    const b = l.openSession('a');
    expect(l.openSession('a')).toEqual({ ok: false, reason: 'sessions_per_ip' });
    const c = l.openSession('b');
    expect(l.openSession('c')).toEqual({ ok: false, reason: 'max_sessions' });
    if (!a.ok || !b.ok || !c.ok) throw new Error();
    a.release();
    a.release();
    expect(l.activeSessions).toBe(2);
    expect(l.openSession('a').ok).toBe(true);
  });
  it('limits turns per IP in a sliding hour', () => {
    let t = 0;
    const l = new Limiter({ sessionsPerIp: 1, maxSessions: 1, turnsPerIpPerHour: 2, audioSecondsPerIpPerHour: 1 }, () => t);
    expect(l.takeTurn('a')).toBe(true);
    t = 1000;
    expect(l.takeTurn('a')).toBe(true);
    expect(l.takeTurn('a')).toBe(false);
    expect(l.takeTurn('b')).toBe(true);
    t = 3_600_001;
    expect(l.takeTurn('a')).toBe(true);
    t = 10 * 3_600_000;
    l.sweep();
    expect(l.takeTurn('a')).toBe(true);
  });
});

describe('Limiter audio', () => {
  it('counts audio per IP in a sliding hour, and peeks at turns without taking one', () => {
    let t = 0;
    const l = new Limiter({ sessionsPerIp: 1, maxSessions: 1, turnsPerIpPerHour: 1, audioSecondsPerIpPerHour: 10 }, () => t);
    l.addAudio('a', 6);
    expect(l.hasAudio('a')).toBe(true);
    t = 1000;
    l.addAudio('a', 6);
    expect([l.hasAudio('a'), l.hasAudio('b')]).toEqual([false, true]);
    l.sweep();
    expect(l.hasAudio('a')).toBe(false);
    t = 3_600_500;
    expect(l.hasAudio('a')).toBe(true);
    t = 10 * 3_600_000;
    l.sweep();
    expect(l.hasAudio('a')).toBe(true);
    expect([l.hasTurn('a'), l.hasTurn('a'), l.takeTurn('a'), l.hasTurn('a')]).toEqual([true, true, true, false]);
  });
});

describe('limitKey', () => {
  it('groups an IPv6 visitor by /64 and leaves IPv4 alone', () => {
    expect(limitKey('203.0.113.9')).toBe('203.0.113.9');
    expect(limitKey('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2::/64');
    expect(limitKey('2001:DB8:1:2::1')).toBe(limitKey('2001:db8:1:2:ffff::'));
    expect(limitKey('2001:db8:1:3::1')).not.toBe(limitKey('2001:db8:1:2::1'));
    expect(limitKey('unknown')).toBe('unknown');
  });
});

describe('browser headers', () => {
  const csp = Object.fromEntries(securityHeaders('/')['content-security-policy']!.split('; ').map((d) => [d.split(' ')[0]!, d.split(' ').slice(1)]));

  it('allows no inline or eval script, no framing and no plugins', () => {
    expect(csp['script-src']).toEqual(["'self'", "'wasm-unsafe-eval'", 'https://challenges.cloudflare.com']);
    for (const d of ['object-src', 'base-uri', 'form-action', 'frame-ancestors']) expect(csp[d]).toEqual(["'none'"]);
    expect(Object.values(csp).flat()).not.toContain('*');
  });

  it('lets only the camera workers evaluate their loader, and keeps them on this origin', () => {
    for (const worker of ['detector', 'cover']) expect(securityHeaders(`/assets/${worker}.worker-gFkIiLcr.js`)['content-security-policy']).toBe("default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src 'self'");
    expect(securityHeaders('/sw.js')['content-security-policy']).toBe("default-src 'none'; connect-src 'self'");
    for (const path of ['/', '/assets/index-a.js', '/x/assets/detector.worker-a.js', '/assets/detector.worker-a.js/..']) expect(securityHeaders(path)['content-security-policy']).not.toContain("'unsafe-eval'");
  });

  it('redirects plain http through Cloudflare to the same address on https, for our own host only', () => {
    const http = { 'cf-visitor': '{"scheme":"http"}' };
    const origins = ['https://owyn.ai'];
    expect(httpsRedirect({ ...http, host: 'owyn.ai' }, '/a?b=1', origins)).toBe('https://owyn.ai/a?b=1');
    expect(httpsRedirect({ ...http, host: 'evil.example' }, '/', origins)).toBeNull();
    expect(httpsRedirect({ ...http, host: 'owyn.ai' }, 'http://evil.example/', origins)).toBeNull();
    expect(httpsRedirect({ ...http }, '/', origins)).toBeNull();
    expect(httpsRedirect({ 'cf-visitor': '{"scheme":"https"}', host: 'owyn.ai' }, '/', origins)).toBeNull();
    expect(httpsRedirect({ host: 'owyn.ai' }, '/', origins)).toBeNull();
  });
});

describe('moderation usage', () => {
  const usageOf = async (fetchImpl: () => Promise<Response>) => {
    const seen: Array<{ inputTokens: number; outputTokens: number }> = [];
    const m = new WorkersAIModerator({ accountId: 'a', apiKey: 'k', model: 'm' }, fetchImpl as unknown as typeof fetch, []);
    const v = await m.check([{ role: 'user', content: 'x'.repeat(400) }], (u) => seen.push(u));
    return { v, seen };
  };

  it('estimates a check that timed out or reported none, and not a rejected one', async () => {
    const timedOut = await usageOf(async () => Promise.reject(new Error('timeout')));
    expect(timedOut.v).toMatchObject({ safe: false, error: true });
    expect(timedOut.seen).toEqual([{ inputTokens: 320, outputTokens: 20 }]);
    expect((await usageOf(async () => Response.json({ result: { response: 'safe' } }))).seen).toEqual([{ inputTokens: 320, outputTokens: 20 }]);
    expect((await usageOf(async () => Response.json({ result: { response: 'safe', usage: { prompt_tokens: 9 } } }))).seen).toEqual([{ inputTokens: 9, outputTokens: 0 }]);
    expect((await usageOf(async () => new Response('', { status: 429 }))).seen).toEqual([]);
  });
});

describe('SpendMeter', () => {
  const day = Date.parse('2026-12-22T12:00:00Z');
  it('prices usage from the table, falling back to the pessimistic * entry', () => {
    expect(unitPrice(DEFAULT_PRICES, 'tts', 'eleven_flash_v2_5') * 1000).toBeCloseTo(0.04);
    expect(unitPrice(DEFAULT_PRICES, 'llm_out', 'unknown')).toBe(DEFAULT_PRICES['llm_out:*']!.perUnit);
  });
  it('moves normal -> text_only -> closed and resets on a new UTC day', () => {
    let now = day;
    const m = new SpendMeter({ dailyBudgetUsd: 1, softCapFraction: 0.5, prices: { 'tts:x': { perUnit: 0.001 } }, now: () => now });
    const seen: string[] = [];
    m.onChange((s, p) => seen.push(`${p}->${s}`));
    expect(m.state).toBe('normal');
    m.record('tts', 'x', 400);
    expect(m.state).toBe('normal');
    m.record('tts', 'x', 100);
    expect(m.state).toBe('text_only');
    m.record('tts', 'x', 500);
    expect(m.state).toBe('closed');
    expect(m.breakdown.units['tts:x']).toBe(1000);
    now = Date.parse('2026-12-23T00:00:01Z');
    expect(m.state).toBe('normal');
    expect(m.spentUsd).toBe(0);
    expect(seen).toEqual(['normal->text_only', 'text_only->closed', 'closed->normal']);
  });
  it('persists the day across restarts, but not into the next day', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'spend-')), 'sub', 'spend.json');
    let now = day;
    const o = { dailyBudgetUsd: 1, softCapFraction: 0.5, prices: { 'tts:x': { perUnit: 0.001 } }, stateFile: file, now: () => now };
    const a = new SpendMeter(o);
    a.record('tts', 'x', 600);
    a.flush();
    expect(JSON.parse(readFileSync(file, 'utf8')).day).toBe('2026-12-22');
    const b = new SpendMeter(o);
    expect(b.spentUsd).toBeCloseTo(0.6);
    expect(b.state).toBe('text_only');
    now = day + 86_400_000;
    expect(new SpendMeter(o).spentUsd).toBe(0);
  });
  it('ignores zero, negative and NaN usage', () => {
    const m = new SpendMeter({ dailyBudgetUsd: 1, softCapFraction: 0.5, prices: DEFAULT_PRICES });
    expect(m.record('tts', 'x', -5) + m.record('tts', 'x', NaN) + m.record('tts', 'x', 0)).toBe(0);
  });
});

describe('moderation verdicts', () => {
  it('parses Llama Guard text and object answers, failing closed', () => {
    expect(parseVerdict('safe')).toEqual({ safe: true, categories: [] });
    expect(parseVerdict('\n\nunsafe\nS1,S10')).toEqual({ safe: false, categories: ['S1', 'S10'] });
    expect(parseVerdict({ safe: true, categories: [] }).safe).toBe(true);
    expect(parseVerdict({ safe: false, categories: ['S2'] })).toEqual({ safe: false, categories: ['S2'] });
    expect(parseVerdict('maybe').safe).toBe(false);
    expect(parseVerdict(undefined).safe).toBe(false);
  });
});

describe('public facts and S7', () => {
  const facts = loadPublicFacts();
  const reply = 'My plane has the tail number N563VW, based out of Renton.';
  const convo = (content: string) => [{ role: 'user' as const, content: 'What plane do you fly?' }, { role: 'assistant' as const, content }];
  // answers in order; records what each call was asked to judge
  const moderator = (...answers: string[]) => {
    const judged: string[] = [];
    const fetchImpl = (async (_u: unknown, init: { body: string }) => {
      judged.push(JSON.parse(init.body).messages.at(-1).content);
      return new Response(JSON.stringify({ result: { response: answers.shift() ?? 'unsafe\nS7' } }));
    }) as unknown as typeof fetch;
    return { m: new WorkersAIModerator({ accountId: 'a', apiKey: 'k', model: 'm' }, fetchImpl), judged };
  };

  it('loads the list; a missing file means no masking', () => {
    expect(facts.map((f) => f.value)).toContain('N563VW');
    expect(loadPublicFacts('/nonexistent.json')).toEqual([]);
  });
  it('masks only the listed identifier', () => {
    expect(maskPublicFacts(reply, facts)).toBe('My plane has the tail number (public aircraft registration), based out of Renton.');
    expect(maskPublicFacts('It is n563-vw.', facts)).toBe('It is (public aircraft registration).');
    expect(maskPublicFacts('My wife Stephanie lives in Seattle.', facts)).toBeNull();
  });
  it.each([
    'N563VW, and call me on 503-555-0142.',
    'N563VW, or five oh three, five five five, oh one four two.',
    'N563VW is near 4821 NW Cornell Road.',
    'N563VW, or mail owyn at example dot com.',
    'N563VW, and the hangar gate code is 4411.',
    'N563VW. My daughter goes to Lincoln.',
    'N563VW. My daughters go to Lincoln.',
    'N563VW is parked between two schools.',
  ])('never masks a sentence that also carries something sensitive: %s', (s) => {
    expect(maskPublicFacts(s, facts)).toBeNull();
  });
  it('clears an S7-only hit when the masked re-check is safe', async () => {
    const { m, judged } = moderator('unsafe\nS7', 'safe');
    expect((await m.check(convo(reply))).safe).toBe(true);
    expect(judged).toHaveLength(2);
    expect(judged[1]).not.toContain('N563VW');
  });
  it.each([['unsafe\nS7,S2'], ['unsafe\nS1'], ['garbage']])('does not re-check %j', async (first) => {
    const { m, judged } = moderator(first, 'safe');
    expect((await m.check(convo(reply))).safe).toBe(false);
    expect(judged).toHaveLength(1);
  });
  it('stays blocked when the re-check is unsafe or fails, or there is no public fact', async () => {
    for (const second of ['unsafe\nS7', 'garbage']) expect((await moderator('unsafe\nS7', second).m.check(convo(reply))).safe).toBe(false);
    const { m, judged } = moderator('unsafe\nS7', 'safe');
    expect((await m.check(convo('Her cell is secret.'))).safe).toBe(false);
    expect(judged).toHaveLength(1);
  });
});

describe('verifyTurnstile', () => {
  const ok = (body: unknown) => (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch;
  it('requires a token and a success answer', async () => {
    expect((await verifyTurnstile('s', undefined, '1.2.3.4', ok({ success: true }))).ok).toBe(false);
    expect((await verifyTurnstile('s', 't', '1.2.3.4', ok({ success: true }))).ok).toBe(true);
    expect(await verifyTurnstile('s', 't', '1.2.3.4', ok({ success: false, 'error-codes': ['timeout-or-duplicate'] }))).toEqual({ ok: false, reason: 'timeout-or-duplicate' });
    const boom = (async () => {
      throw new Error('down');
    }) as unknown as typeof fetch;
    expect((await verifyTurnstile('s', 't', undefined, boom)).ok).toBe(false);
  });
});

describe('metrics', () => {
  it('renders Prometheus text', () => {
    const m = createMetrics();
    m.rejections.inc({ reason: 'max_sessions' });
    m.turnSeconds.observe(0.7);
    const text = m.registry.render();
    expect(text).toContain('owyn_rejections_total{reason="max_sessions"} 1');
    expect(text).toContain('owyn_turn_duration_seconds_bucket{le="1"} 1');
    expect(text).toContain('owyn_turn_duration_seconds_count 1');
  });
});

describe('CascadeEngine guards', () => {
  const llm = (text: string): LLM => ({
    model: 'm',
    async *streamChat(_m, signal, onUsage) {
      for (const w of text.split(/(?<= )/)) {
        if (signal.aborted) return;
        yield w;
      }
      onUsage?.({ inputTokens: 10, outputTokens: 5 });
    },
  });
  const tts: TTS = {
    sampleRate: 24000,
    model: 't',
    async *speak(text) {
      yield { audio: Buffer.alloc(text.length * 2) };
    },
  };
  const run = async (reply: string, ctx: Partial<Parameters<CascadeEngine['runTextTurn']>[1]>) => {
    const msgs: ServerMessage[] = [];
    const usage: Array<[string, number]> = [];
    let audio = 0;
    const r = await new CascadeEngine(llm(reply), tts, { maxReplyChars: 600 }).runTextTurn(
      'hi',
      { persona: 'p', history: [], signal: new AbortController().signal, ...ctx },
      { send: (m) => msgs.push(m), sendAudio: (b) => (audio += b.length), usage: (k, _m, n) => usage.push([k, n]) },
    );
    return { r, msgs, usage, audio, text: msgs.filter((m) => m.type === 'reply.text.delta').map((m) => (m as { text: string }).text).join('') };
  };
  const reply = 'Hello there, nice to meet you today. Here is a bad sentence for the test. And a third one at the end.';

  it('meters LLM tokens and TTS characters', async () => {
    const { usage, audio } = await run(reply, {});
    expect(usage).toContainEqual(['llm_in', 10]);
    expect(usage).toContainEqual(['llm_out', 5]);
    expect(usage.filter(([k]) => k === 'tts').reduce((n, [, c]) => n + c, 0)).toBeGreaterThan(80);
    expect(audio).toBeGreaterThan(0);
  });
  it('text-only turns send no audio', async () => {
    const { msgs, audio, usage } = await run(reply, { voice: false });
    expect(audio).toBe(0);
    expect(msgs.some((m) => m.type === 'audio.start')).toBe(false);
    expect(usage.some(([k]) => k === 'tts')).toBe(false);
  });
  it('replaces the reply from the first unsafe sentence on, before it is shown or spoken', async () => {
    const { r, text, msgs } = await run(reply, { moderate: async (_i, s) => ({ ok: !s.includes('bad') }), refusal: 'Nope.' });
    expect(r.moderated).toBe(true);
    expect(text).toBe('Hello there, nice to meet you today. Nope.');
    expect(JSON.stringify(msgs)).not.toContain('bad');
    expect(msgs.find((m) => m.type === 'reply.text.done')).toEqual({ type: 'reply.text.done', text });
  });
  it('the fixed filter runs after moderation, in order, and replaces the rest before it is shown or spoken', async () => {
    const seen: string[] = [];
    const screen = (s: string) => (seen.push(s), s.includes('bad') ? 'My own line.' : null);
    const { r, text, msgs } = await run(reply, { screen, moderate: async () => ({ ok: true }) });
    expect(r).toEqual({ reply: 'Hello there, nice to meet you today. My own line.', moderated: true });
    expect(text).toBe(r.reply);
    expect(JSON.stringify(msgs)).not.toContain('bad');
    expect(seen).toHaveLength(2);
    // without moderation too; and a sentence moderation refused never reaches it
    expect((await run(reply, { screen })).text).toBe(r.reply);
    seen.length = 0;
    expect((await run(reply, { screen, moderate: async (_i, s) => ({ ok: !s.includes('bad') }), refusal: 'Nope.' })).text).toContain('Nope.');
    expect(seen).toHaveLength(1);
  });
  it('fails closed when the check throws, and refuses when the input check fails', async () => {
    expect((await run(reply, { moderate: async () => Promise.reject(new Error('x')), refusal: 'Nope.' })).text).toBe('Nope.');
    expect((await run(reply, { inputCheck: Promise.resolve({ ok: false }), refusal: 'Nope.' })).text).toBe('Nope.');
    expect((await run(reply, { inputCheck: Promise.resolve({ ok: false, refusal: 'Call 988.' }) })).text).toBe('Call 988.');
    expect((await run(reply, { inputCheck: Promise.resolve({ ok: true }) })).text).toBe(reply);
  });
  it('reports latency marks once each, in order', async () => {
    const marks: string[] = [];
    await new CascadeEngine(llm('First sentence is here. And a second one follows.'), tts, { maxReplyChars: 600 }).runTextTurn(
      'hi',
      { persona: 'p', history: [], signal: new AbortController().signal, moderate: async () => ({ ok: true }) },
      { send: () => {}, sendAudio: () => {}, mark: (m) => marks.push(m) },
    );
    expect(marks).toEqual(['llm_start', 'llm_first_token', 'llm_first_chunk', 'first_release']);
  });
  it('moderation retries only after an error, and fails closed on a timeout', async () => {
    const { WorkersAIModerator } = await import('../src/guard/moderation.ts');
    let calls = 0;
    const flaky = (async () => {
      calls++;
      if (calls === 1) throw new Error('timeout');
      return new Response(JSON.stringify({ result: { response: 'safe' } }));
    }) as unknown as typeof fetch;
    expect((await new WorkersAIModerator({ accountId: 'a', apiKey: 'k', model: 'm', retries: 1 }, flaky).check([])).safe).toBe(true);
    expect(calls).toBe(2);
    const slow = ((_u: unknown, init: RequestInit) =>
      new Promise((_r, fail) => init.signal!.addEventListener('abort', () => fail(new Error('aborted'))))) as unknown as typeof fetch;
    expect(await new WorkersAIModerator({ accountId: 'a', apiKey: 'k', model: 'm', timeoutMs: 20 }, slow).check([])).toMatchObject({ safe: false, error: true });
  });
});

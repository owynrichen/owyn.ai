// main.ts: voice input (batch and streaming STT), speculation, voice commands, tone and tools.
import { afterEach, describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, type ServerMessage } from '../../shared/protocol.ts';
import { createFakes, held, startServer, until, type Client, type TestServer } from './harness/main-server.ts';

let s: TestServer;
afterEach(() => s.stop());

const final = (got: ServerMessage[]) => got.find((m) => m.type === 'transcript.final');
/** an utterance ended by the client: the messages up to turn.end */
async function utter(c: Client, seconds = 1) {
  const from = c.messages.length;
  c.audio(seconds);
  c.send({ type: 'audio.end' });
  await c.next('turn.end');
  return c.messages.slice(from);
}

describe('batch voice input', () => {
  it('transcribes the utterance, fixes the name and replies', async () => {
    const fakes = createFakes();
    let bytes = 0;
    fakes.transcribe = async (pcm) => ((bytes = pcm.length), 'Hey Owen, what do you do?');
    s = await startServer({ PROMETHEUS_METRICS_TOKEN: 't' }, fakes);
    const c = await s.session();
    const got = await utter(c, 1);
    expect(bytes).toBe(32000);
    expect(final(got)).toMatchObject({ text: 'Hey Owyn, what do you do?' });
    expect(got.at(-1)).toMatchObject({ reason: 'complete', timings: { stt: expect.any(Number) } });
    expect(await s.metrics()).toContain('owyn_stt_name_fix_total{source="batch"} 1');
    expect(fakes.prewarms).toBe(1);
  });

  it('honours the announced input rate, and ignores an absurd one', async () => {
    const rates: number[] = [];
    const fakes = createFakes();
    fakes.transcribe = async (_p, rate) => (rates.push(rate), 'hi');
    s = await startServer({}, fakes);
    await utter(await s.session({ inputSampleRate: 8000 }));
    await utter(await s.session({ inputSampleRate: 1e9 }));
    expect(rates).toEqual([8000, 16000]);
  });

  it('skips under 0.2 s, an empty transcript and a cancelled utterance', async () => {
    const fakes = createFakes();
    fakes.transcribe = async () => '';
    s = await startServer({}, fakes);
    const c = await s.session();
    await utter(c, 0.1);
    expect(fakes.sttCalls).toBe(0);
    await utter(c, 1);
    c.audio(1);
    c.send({ type: 'audio.cancel' });
    await utter(c, 0.1);
    expect(fakes.sttCalls).toBe(1);
    expect(fakes.llmCalls).toHaveLength(0);
  });

  it('handles voice commands without the LLM', async () => {
    const fakes = createFakes();
    fakes.transcribe = async () => 'Owyn, show controls';
    s = await startServer({}, fakes);
    const got = await utter(await s.session());
    expect(got.find((m) => m.type === 'ui.command')).toEqual({ type: 'ui.command', command: 'reveal' });
    expect(fakes.llmCalls).toHaveLength(0);
  });

  it('caps one utterance and the session’s listening budget', async () => {
    const fakes = createFakes();
    const sizes: number[] = [];
    fakes.transcribe = async (pcm) => (sizes.push(pcm.length), 'hi');
    s = await startServer({ MAX_UTTERANCE_SECONDS: '1', STT_SECONDS_PER_SESSION: '1.5' }, fakes);
    const c = await s.session();
    c.audio(0.8);
    c.audio(0.8); // over the cap: dropped
    await utter(c, 0.1);
    expect(sizes).toEqual([(0.8 + 0.1) * 32000]);
    expect(s.logs.join('\n')).toContain('utterance capped at 1s');
    c.audio(1);
    c.send({ type: 'audio.end' });
    expect(await c.next('error')).toMatchObject({ code: 'rate_limited', message: expect.stringContaining('type') });
    expect(sizes).toHaveLength(1);
    expect((await c.turn('typing still works')).at(-1)).toMatchObject({ reason: 'complete' });
  });

  it('reports an STT failure as an engine error', async () => {
    const fakes = createFakes();
    fakes.transcribe = async () => {
      throw new Error('STT timeout');
    };
    s = await startServer({}, fakes);
    const got = await utter(await s.session());
    expect(got.find((m) => m.type === 'error')).toMatchObject({ code: 'engine' });
    expect(got.at(-1)).toMatchObject({ reason: 'error' });
  });
});

describe('streaming STT', () => {
  async function start(env: Record<string, string> = {}) {
    const fakes = createFakes();
    fakes.stream = true;
    fakes.transcribe = async () => 'batch heard this';
    s = await startServer({ PROMETHEUS_METRICS_TOKEN: 't', ...env }, fakes);
    return { fakes, c: await s.session() };
  }
  /** sends audio and returns the stream it opened */
  async function talk(c: Client, fakes: ReturnType<typeof createFakes>) {
    const n = fakes.streams.length;
    c.audio(1);
    await until(() => fakes.streams.length > n);
    return fakes.streams[n]!;
  }

  it('ends the turn on the server’s end of turn and drops frames until the client acknowledges', async () => {
    const { fakes, c } = await start();
    const st = await talk(c, fakes);
    st.emit({ type: 'end', transcript: 'what do you do' });
    await c.next('input.endpoint');
    c.audio(1); // in flight
    c.send({ type: 'audio.end' });
    expect((await c.next('turn.end')).timings!.models!.stt).toBe('@cf/deepgram/flux');
    expect(final(c.messages)).toMatchObject({ text: 'what do you do' });
    expect(fakes.streams).toHaveLength(1);
    expect(fakes.sttCalls).toBe(0);
    expect(await s.metrics()).toContain('owyn_stt_stream_total{outcome="server_endpoint"} 1');
  });

  it('forces the end of the turn when the client ends first (push-to-talk)', async () => {
    const { fakes, c } = await start();
    c.send({ type: 'audio.mode', mode: 'ptt' });
    const st = await talk(c, fakes);
    expect(st.hold).toBe(true);
    c.send({ type: 'audio.end' });
    await until(() => st.forced);
    st.emit({ type: 'end', transcript: 'held words', forced: true });
    await c.next('turn.end');
    expect(final(c.messages)).toMatchObject({ text: 'held words' });
    expect(st.closed).toBe(true);
    expect(fakes.sttCalls).toBe(0);
  });

  it('falls back to batch STT when the stream does not answer in time', async () => {
    const { fakes, c } = await start({ STT_STREAM_FALLBACK_MS: '30' });
    await talk(c, fakes);
    c.send({ type: 'audio.end' });
    await c.next('turn.end');
    expect(final(c.messages)).toMatchObject({ text: 'batch heard this' });
    expect(await s.metrics()).toContain('owyn_stt_stream_total{outcome="fallback"} 1');
  });

  it('falls back to batch STT after a stream error', async () => {
    const { fakes, c } = await start();
    const st = await talk(c, fakes);
    st.emit({ type: 'error', transcript: '', error: 'socket closed' });
    st.emit({ type: 'error', transcript: '', error: 'socket closed' });
    c.send({ type: 'audio.end' });
    await c.next('turn.end');
    expect(final(c.messages)).toMatchObject({ text: 'batch heard this' });
    expect(st.closed).toBe(true);
    expect(s.logs.filter((l) => l.includes('stream stt failed'))).toHaveLength(1);
  });

  it('races batch STT while the stream has not connected, and waits for the stream if batch fails', async () => {
    const { fakes, c } = await start({ STT_STREAM_FALLBACK_MS: '200' });
    fakes.connected = false;
    await talk(c, fakes);
    c.send({ type: 'audio.end' });
    await c.next('turn.end');
    expect(final(c.messages)).toMatchObject({ text: 'batch heard this' });

    fakes.transcribe = async () => {
      throw new Error('batch down');
    };
    const st = await talk(c, fakes);
    c.send({ type: 'audio.end' });
    await until(() => st.forced);
    st.emit({ type: 'end', transcript: 'stream won', forced: true });
    await c.next('turn.end');
    expect(c.messages.filter((m) => m.type === 'transcript.final').at(-1)).toMatchObject({ text: 'stream won' });
  });

  it('closes the stream on cancel and on disconnect', async () => {
    const { fakes, c } = await start();
    const st = await talk(c, fakes);
    c.send({ type: 'audio.cancel' });
    await until(() => st.closed);
    st.emit({ type: 'end', transcript: 'late' }); // a cancelled stream starts no turn
    await talk(c, fakes);
    c.ws.close();
    await c.closed;
    expect(fakes.llmCalls).toHaveLength(0);
  });
});

describe('streaming STT limits', () => {
  const FLUX = 'owyn_usage_units_total{kind="stt",model="@cf/deepgram/flux"}';
  async function start(env: Record<string, string> = {}) {
    const fakes = createFakes();
    fakes.stream = true;
    s = await startServer({ PROMETHEUS_METRICS_TOKEN: 't', ...env }, fakes);
    return { fakes, c: await s.session() };
  }
  const streamed = async () => Number((await s.metrics()).split('\n').find((l) => l.startsWith(FLUX))?.split(' ').at(-1) ?? 0);
  /** speaks and takes it back, as a false start or a client that never means to end the utterance */
  async function cancelled(c: Client, fakes: ReturnType<typeof createFakes>, seconds = 1) {
    const n = fakes.streams.length;
    c.audio(seconds);
    c.send({ type: 'audio.cancel' });
    await c.turn(`after ${n}`); // everything before it has been handled
  }

  it('meters each streamed second once: answered, cancelled, refused or cut off', async () => {
    const { fakes, c } = await start({ TURNS_PER_MINUTE: '2' });
    c.audio(1);
    await until(() => fakes.streams.length === 1);
    fakes.streams[0]!.emit({ type: 'end', transcript: 'hi' });
    c.send({ type: 'audio.end' });
    await c.next('turn.end');
    expect(await streamed()).toBe(1);
    await cancelled(c, fakes, 2);
    expect(await streamed()).toBe(3);

    const other = await s.session();
    other.audio(1);
    await until(() => fakes.streams.length === 3);
    other.ws.close();
    await other.closed;
    await until(() => fakes.streams[2]!.closed);
    expect(await streamed()).toBe(4);
  });

  it('counts cancelled audio towards the session budget, then opens no more streams', async () => {
    const { fakes, c } = await start({ STT_SECONDS_PER_SESSION: '2' });
    await cancelled(c, fakes);
    await cancelled(c, fakes);
    expect(fakes.streams).toHaveLength(2);
    c.audio(1);
    c.send({ type: 'audio.end' });
    expect(await c.next('error')).toMatchObject({ code: 'rate_limited', message: expect.stringContaining('type') });
    expect(fakes.streams).toHaveLength(2);
    expect(fakes.sttCalls).toBe(0);
  });

  it('limits audio per visitor and hour across sessions', async () => {
    const { fakes, c } = await start({ STT_SECONDS_PER_IP_PER_HOUR: '1' });
    await cancelled(c, fakes);
    const again = await s.session();
    again.audio(1);
    again.send({ type: 'audio.end' });
    expect(await again.next('error')).toMatchObject({ code: 'rate_limited', message: expect.stringContaining('one hour') });
    expect(fakes.streams).toHaveLength(1);
    expect(await s.metrics()).toContain('owyn_rejections_total{reason="audio_per_ip"} 1');
  });

  it.each([
    ['the turn limit is used up', { TURNS_PER_MINUTE: '1' }],
    ['the hourly turns are used up', { TURNS_PER_IP_PER_HOUR: '1' }],
  ])('opens no stream once %s', async (_why, env) => {
    const { fakes, c } = await start(env as Record<string, string>);
    await c.turn('typed');
    c.audio(1);
    c.send({ type: 'audio.end' });
    expect((await c.next('error')).code).toBe('rate_limited');
    expect(fakes.streams).toHaveLength(0);
    expect(fakes.sttCalls).toBe(0);
  });

  it('opens no stream while the service is closed', async () => {
    const { fakes, c } = await start({ DAILY_BUDGET_USD: '0' });
    c.audio(1);
    c.send({ type: 'audio.end' });
    expect((await c.next('error')).code).toBe('closed');
    expect(fakes.streams).toHaveLength(0);
  });

  it('caps how many streams a session opens a minute', async () => {
    const { fakes, c } = await start();
    for (let i = 0; i < 40; i++) {
      c.audio(0.01);
      c.send({ type: 'audio.cancel' });
    }
    await c.turn('done');
    expect(fakes.streams).toHaveLength(30);
  });

  it('keeps the input rate of the first session.start, so audio is not under-counted', async () => {
    const { fakes, c } = await start();
    c.send({ type: 'session.start', protocol: PROTOCOL_VERSION, inputSampleRate: 48000 });
    await cancelled(c, fakes, 3);
    expect(await streamed()).toBe(3);
    expect(c.messages.filter((m) => m.type === 'session.ready')).toHaveLength(1);
  });
});

describe('speculative turns', () => {
  async function start(env: Record<string, string> = {}) {
    const fakes = createFakes();
    fakes.stream = true;
    s = await startServer({ SPECULATIVE_LLM: 'on', PROMETHEUS_METRICS_TOKEN: 't', ...env }, fakes);
    const c = await s.session();
    c.audio(1);
    await until(() => fakes.streams.length);
    return { fakes, c, st: fakes.streams[0]! };
  }

  it('starts the LLM on an eager end of turn but releases nothing until it is confirmed', async () => {
    const { fakes, c, st } = await start();
    st.emit({ type: 'eager', transcript: 'What do you do' });
    await until(() => fakes.llmCalls.length === 1);
    await new Promise((r) => setTimeout(r, 40));
    expect(c.messages.map((m) => m.type)).toEqual(['session.ready', 'service.status']);
    expect(fakes.spoken).toEqual([]);
    st.emit({ type: 'end', transcript: 'what do you do?' });
    expect((await c.next('turn.end')).reason).toBe('complete');
    expect(fakes.llmCalls).toHaveLength(1);
    expect(fakes.spoken.length).toBeGreaterThan(0);
    expect(await s.metrics()).toContain('owyn_speculation_total{outcome="committed"} 1');
  });

  it('confirms a speculation when the client ends the utterance', async () => {
    const { fakes, c, st } = await start();
    st.emit({ type: 'eager', transcript: 'what do you do' });
    await until(() => fakes.llmCalls.length === 1);
    c.send({ type: 'audio.end' });
    await until(() => st.forced);
    st.emit({ type: 'end', transcript: 'What do you do?', forced: true });
    await c.next('turn.end');
    expect(fakes.llmCalls).toHaveLength(1);
  });

  it('drops a speculation that does not match the final transcript and answers that instead', async () => {
    const { fakes, c, st } = await start();
    st.emit({ type: 'eager', transcript: 'what do you' });
    await until(() => fakes.llmCalls.length === 1);
    c.send({ type: 'audio.end' });
    await until(() => st.forced);
    st.emit({ type: 'end', transcript: 'what do you fly', forced: true });
    await c.next('turn.end');
    expect(fakes.llmCalls.at(-1)!.at(-1)!.content).toBe('what do you fly');
    expect(c.messages.filter((m) => m.type === 'turn.end')).toHaveLength(1);
    expect(await s.metrics()).toContain('owyn_speculation_total{outcome="mismatch"} 1');
  });

  it('drops resumed speculations, meters their waste and caps them per utterance', async () => {
    const { fakes, c, st } = await start({ SPECULATIVE_MAX_PER_UTTERANCE: '1' });
    st.emit({ type: 'eager', transcript: 'so I was' });
    await until(() => fakes.llmCalls.length === 1);
    await new Promise((r) => setTimeout(r, 40));
    st.emit({ type: 'resumed', transcript: 'so I was' });
    await new Promise((r) => setTimeout(r, 40));
    st.emit({ type: 'eager', transcript: 'so I was saying' });
    await new Promise((r) => setTimeout(r, 40));
    expect(fakes.llmCalls).toHaveLength(1);
    expect(c.messages).toHaveLength(2);
    const text = await s.metrics();
    expect(text).toContain('owyn_speculation_total{outcome="resumed"} 1');
    expect(text).toContain('owyn_speculation_total{outcome="capped"} 1');
    expect(text).toContain('owyn_speculation_wasted_units_total{kind="llm_in",model="fake-llm"}');
  });

  it('never speculates on a voice command', async () => {
    const { fakes, st } = await start();
    st.emit({ type: 'eager', transcript: 'show controls' });
    await new Promise((r) => setTimeout(r, 40));
    expect(fakes.llmCalls).toHaveLength(0);
  });

  it('refuses to commit over the per-minute turn limit', async () => {
    const { fakes, c, st } = await start({ TURNS_PER_MINUTE: '1' });
    await c.turn('typed first');
    st.emit({ type: 'eager', transcript: 'and then' });
    await until(() => fakes.llmCalls.length === 2);
    st.emit({ type: 'end', transcript: 'and then' });
    expect((await c.next('error')).code).toBe('rate_limited');
    expect(c.messages.filter((m) => m.type === 'turn.end')).toHaveLength(1);
  });

  it('aborts a speculation when the visitor leaves', async () => {
    const { fakes, c, st } = await start();
    let signal: AbortSignal | undefined;
    fakes.reply = (m, sig) => ((signal = sig), held().reply(m, sig));
    st.emit({ type: 'eager', transcript: 'bye' });
    await until(() => signal);
    c.ws.close();
    await until(() => signal!.aborted);
  });
});

describe('tone', () => {
  it('sends the mood, adds tone lines to the prompt and uses the voice for it', async () => {
    s = await startServer();
    const c = await s.session();
    const got = await c.turn('I am so frustrated, this is broken and annoying');
    expect(got.find((m) => m.type === 'mood')).toEqual({ type: 'mood', mood: 'frustrated' });
    expect(s.fakes.llmCalls[0]![0]!.content).toMatch(/frustrat/i);
    expect(s.fakes.voiceSettings).toBeGreaterThan(1);
  });

  it('is silent with TONE=off', async () => {
    s = await startServer({ TONE: 'off' });
    const got = await (await s.session()).turn('I am so frustrated');
    expect(got.some((m) => m.type === 'mood')).toBe(false);
  });
});

describe('tools', () => {
  it('reports a tool call by name and hints turn.slow', async () => {
    const fakes = createFakes();
    s = await startServer({ TOOLS: 'on', TOOLS_ALLOW: 'local_time', TURN_SLOW_HINT_MS: '0', PROMETHEUS_METRICS_TOKEN: 't' }, fakes);
    fakes.llm.streamChat = async function* (messages, _signal, _usage, _events, tools) {
      fakes.llmCalls.push(messages);
      if (fakes.llmCalls.length === 1) {
        yield '';
        tools!.onToolCalls([{ id: '1', name: 'local_time', arguments: '{"place":"Seattle"}' }]);
      } else yield 'It is late there. ';
    };
    fakes.web = (url) => (url.includes('geocoding-api') ? Response.json({ results: [{ name: 'Seattle', latitude: 47.6, longitude: -122.3, timezone: 'America/Los_Angeles', country_code: 'US' }] }) : undefined);
    const c = await s.session();
    const got = await c.turn('what time is it in Seattle?');
    expect(got.filter((m) => m.type === 'tool.status')).toMatchObject([
      { tool: 'local_time', state: 'start' },
      { tool: 'local_time', state: 'done' },
    ]);
    expect(got.find((m) => m.type === 'turn.slow')).toEqual({ type: 'turn.slow', reason: 'tool' });
    expect(JSON.stringify(got)).not.toContain('arguments');
    expect(got.at(-1)).toMatchObject({ timings: { tool: expect.any(Number), models: { tool: 'local_time' } } });
    expect(await s.metrics()).toContain('owyn_tool_calls_total{outcome="ok",tool="local_time"} 1');
  });
});

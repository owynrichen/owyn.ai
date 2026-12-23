// Headless browser check of the built page against a running server (no STT/LLM/TTS calls unless a voice file is given):
//   npx tsx scripts/check-page.ts [http://127.0.0.1:3000] [--voice utterance.wav] [--shot out.png]
// Uses the installed Google Chrome (or CHROME_PATH). getUserMedia is stubbed with a stream that plays a WAV
// (silence by default): Chrome's own fake capture device hangs on macOS without a TCC grant.
// Checks: the page loads, the UI is hidden by default with the AI label visible, the tap starts it, the mic runs,
// and the reveal shortcut works. With --voice it waits for a whole voice turn and prints its latency.
// Screenshots always use ?clay=1 so they never show the textured head.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args.splice(i, 2)[1] : undefined;
};
const voice = opt('--voice');
const shot = opt('--shot');
const base = args[0] ?? 'http://127.0.0.1:3000';

let audio = voice ? resolve(voice) : '';
if (!audio) {
  // 3 s of 16 kHz silence
  const pcm = Buffer.alloc(16000 * 2 * 3);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28);
  h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  audio = join(mkdtempSync(join(tmpdir(), 'owyn-check-')), 'silence.wav');
  writeFileSync(audio, Buffer.concat([h, pcm]));
}

const fail = (msg: string) => {
  console.error('FAIL:', msg);
  process.exitCode = 1;
};

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--autoplay-policy=no-user-gesture-required'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.text().includes('microphone') && errors.push(m.text()));
  page.on('console', (m) => m.type() === 'error' && !m.text().startsWith('Failed to load resource') && errors.push(m.text()));
  page.on('response', (r) => r.status() >= 400 && !r.url().endsWith('/favicon.ico') && errors.push(`${r.status()} ${r.url()}`));
  await page.addInitScript((b64: string) => {
    // ground truth for the turn timing (independent of the app's own metrics): when the fake mic's speech really
    // ends, when the state changes, and when protocol messages go out / come in
    const trace: { speechEnd: number; states: Array<[number, string]>; sent: Record<string, number>; got: Record<string, number> } = { speechEnd: 0, states: [], sent: {}, got: {} };
    Object.assign(window, { __trace: trace });
    // polled (no named functions in here: tsx's __name helper doesn't exist in the page)
    setInterval(() => {
      const s = document.body?.dataset.state ?? '';
      if (s && trace.states.at(-1)?.[1] !== s) trace.states.push([performance.now(), s]);
    }, 5);
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (d) {
      if (typeof d === 'string') trace.sent[JSON.parse(d).type] ??= performance.now();
      if (!(this as unknown as { __traced?: boolean }).__traced) {
        (this as unknown as { __traced?: boolean }).__traced = true;
        this.addEventListener('message', (e: MessageEvent) => {
          const type = typeof e.data === 'string' ? JSON.parse(e.data).type : 'binary';
          if (trace.sent['audio.end'] || type === 'input.endpoint') trace.got[type] ??= performance.now();
        });
      }
      return send.call(this, d);
    };
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      await ctx.resume();
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const buf = await ctx.decodeAudioData(bytes.buffer);
      const ch = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < ch.length; i++) if (Math.abs(ch[i]!) > 0.02) last = i;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const dest = ctx.createMediaStreamDestination();
      src.connect(dest);
      src.start(ctx.currentTime + 1.5); // after the VAD has learnt the noise floor
      trace.speechEnd = performance.now() + (1.5 + last / buf.sampleRate) * 1000;
      return dest.stream;
    };
  }, readFileSync(audio).toString('base64'));
  await page.goto(`${base}/?debug=1&clay=1`);

  await page.waitForSelector('#start-btn:not([disabled])', { timeout: 10_000 });
  if (!(await page.isHidden('#panel'))) fail('panel visible by default');
  if (!(await page.isHidden('#caption'))) fail('captions visible by default');
  if (!(await page.isVisible('#ai-disclosure'))) fail('AI disclosure not visible');
  if (await page.isVisible('#ask-btn')) fail('text input visible by default');

  await page.click('#start-btn');
  await page.waitForFunction(() => window.__owyn?.state === 'idle' || window.__owyn?.state === 'hearing', null, { timeout: 5000 });
  await page.waitForSelector('#intro', { state: 'detached', timeout: 3000 });
  await page.waitForFunction(() => /mic (handsfree|off)/.test(document.getElementById('debug')!.textContent ?? '') && !/mic off/.test(document.getElementById('debug')!.textContent ?? ''), null, { timeout: 5000 }).catch(() => {});
  const mic = await page.evaluate(() => document.getElementById('debug')!.textContent ?? '');
  if (!/mic handsfree/.test(mic)) fail('mic not in hands-free mode: ' + mic.split('\n')[3]);
  if (!(await page.isVisible('#ai-disclosure'))) fail('AI disclosure hidden after start');

  await page.keyboard.press('`');
  if (!(await page.isVisible('#panel'))) fail('` did not reveal the panel');
  await page.keyboard.press('Escape');
  if (!(await page.isHidden('#panel'))) fail('Escape did not hide the panel');

  if (voice) {
    await page.waitForFunction(() => (window.__owyn?.lastTranscriptMs ?? 0) > 0, null, { timeout: 30_000 });
    await page.waitForFunction(() => window.__owyn?.state === 'idle', null, { timeout: 60_000 });
    console.log('voice turn', await page.evaluate(() => window.__owyn), 'panel revealed:', await page.isVisible('#panel'));
    // times from the true end of speech (ms); `thinking` = the last entry into thinking (a provisional one that
    // resumed doesn't count), `flips` = provisional thinking entries that went back to hearing
    type Trace = { speechEnd: number; states: Array<[number, string]>; sent: Record<string, number>; got: Record<string, number> };
    const [tr, m] = await page.evaluate(() => [(window as unknown as { __trace: Trace }).__trace, window.__owyn!] as const);
    const rel = (t: number | undefined) => (t ? Math.round(t - tr.speechEnd) : undefined);
    const thinking = tr.states.filter(([, s]) => s === 'thinking');
    const audioEnd = tr.sent['audio.end'];
    const own = (m as unknown as { turn?: { fillerAt?: number } }).turn;
    const turn = {
      thinking: rel(thinking.at(-1)?.[0]),
      flips: thinking.length - 1,
      audioEnd: rel(audioEnd),
      endpoint: rel(tr.got['input.endpoint']),
      slow: rel(tr.got['turn.slow']),
      transcript: rel(tr.got['transcript.final']),
      firstText: rel(tr.got['reply.text.delta']),
      audioStart: rel(tr.got['audio.start']),
      firstSample: audioEnd && m.lastFirstSampleMs ? rel(audioEnd + m.lastFirstSampleMs) : undefined,
      filler: m.lastFiller || '-',
      fillerStart: own?.fillerAt ? rel(own.fillerAt) : audioEnd && m.lastFillerMs ? rel(audioEnd + m.lastFillerMs) : undefined,
    };
    console.log('TURN', JSON.stringify(turn));
    if (process.env.TRACE) console.log('TRACE', JSON.stringify({ tr, own: m.turn, dbg: await page.evaluate(() => document.getElementById('debug')!.textContent) }));
  }

  const head = await page.evaluate(() => (document.getElementById('debug')!.textContent ?? '').split('\n').slice(1, 3).join(' | '));
  console.log('render:', head);
  if (shot) await page.screenshot({ path: shot });
  for (const [w, h] of [[390, 844], [844, 390]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(1000);
    if (shot) await page.screenshot({ path: shot.replace(/(\.png)?$/, `-${w}x${h}.png`) });
  }
  if (errors.length) fail('page errors: ' + errors.join('; '));
  if (!process.exitCode) console.log('PASS');
} finally {
  await browser.close();
}

// Headless check of the neural VAD against a running server (built client):
//   npx tsx scripts/check-vad.ts [http://127.0.0.1:3000]
// A fake mic stream plays speech (a `say` sentence from the VAD fixtures, tools/vad/fixtures.ts, or Owyn's
// filler clip) after 2 s of silence. Checks that the Silero worker loads its WASM and model from this origin only,
// scores the stream (the probability rises on speech and the VAD starts), and prints its load time, inference cost
// and lag. Then ?vad=energy: no model is loaded and the energy VAD is used.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const base = process.argv[2] ?? 'http://127.0.0.1:3000';
const fail = (msg: string) => {
  console.error('FAIL:', msg);
  process.exitCode = 1;
};
const fixture = join(import.meta.dirname, '..', 'tools', 'vad', '.cache', 'say-1.wav');
const speech = existsSync(fixture) ? readFileSync(fixture) : readFileSync(join(import.meta.dirname, '..', 'public', 'fillers', 'thats-a-good-one.mp3'));

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--autoplay-policy=no-user-gesture-required'],
});

async function open(query: string) {
  const page = await browser.newPage();
  const errors: string[] = [];
  const offsite: string[] = [];
  const models: string[] = [];
  page.on('requestfinished', (r) => /\.wasm|\.onnx/.test(r.url()) && models.push(r.url()));
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith('data:') && !u.startsWith('blob:') && new URL(u).origin !== new URL(base).origin) offsite.push(u);
  });
  await page.addInitScript((b64: string) => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      await ctx.resume();
      const buf = await ctx.decodeAudioData(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const dest = ctx.createMediaStreamDestination();
      src.connect(dest);
      src.start(ctx.currentTime + 2);
      return dest.stream;
    };
    const w = window as unknown as { __states: string[] };
    w.__states = [];
    setInterval(() => {
      const s = (window as unknown as { __owyn?: { state: string } }).__owyn?.state;
      if (s && w.__states.at(-1) !== s) w.__states.push(s);
    }, 20);
  }, speech.toString('base64'));
  await page.goto(`${base}/?debug=1&clay=1${query}`);
  await page.waitForSelector('#start-btn:not([disabled])', { timeout: 10_000 });
  await page.click('#start-btn');
  return { page, errors, offsite, models };
}

const micLine = async (page: Awaited<ReturnType<typeof open>>['page']) =>
  (await page.evaluate(() => document.getElementById('debug')!.textContent ?? '')).split('\n').find((l) => l.startsWith('mic ')) ?? '';

try {
  {
    const { page, errors, offsite, models } = await open('');
    await page.waitForFunction(() => /vad silero/.test(document.getElementById('debug')!.textContent ?? ''), null, { timeout: 20_000 }).catch(() => fail('Silero did not load'));
    let maxP = 0;
    for (let i = 0; i < 60; i++) {
      const m = /p (\d\.\d\d)/.exec(await micLine(page));
      if (m) maxP = Math.max(maxP, Number(m[1]));
      await page.waitForTimeout(100);
    }
    const line = await micLine(page);
    const states = await page.evaluate(() => (window as unknown as { __states: string[] }).__states);
    if (maxP < 0.8) fail(`speech probability never rose (max ${maxP})`);
    if (!states.includes('hearing')) fail('the VAD never started: ' + states.join(' '));
    if (!models.some((n) => n.includes('silero_vad_v5.onnx')) || !models.some((n) => n.includes('ort-wasm'))) fail('model/runtime not loaded: ' + models.join(', '));
    if (offsite.length) fail('off-origin requests: ' + offsite.join(', '));
    if (errors.length) fail('page errors: ' + errors.join('; '));
    console.log(`silero: max p ${maxP}, states ${states.join(' > ')}\n  ${line.slice(line.indexOf('vad '))}`);
    await page.close();
  }
  {
    const { page, errors, models } = await open('&vad=energy');
    await page.waitForTimeout(4000);
    const line = await micLine(page);
    if (!/vad energy/.test(line)) fail('?vad=energy not honoured: ' + line);
    if (models.some((n) => /silero|ort-wasm/.test(n))) fail('model loaded with ?vad=energy');
    if (errors.length) fail('page errors: ' + errors.join('; '));
    console.log('energy: ok');
    await page.close();
  }
} finally {
  await browser.close();
}
if (!process.exitCode) console.log('vad check: ok');

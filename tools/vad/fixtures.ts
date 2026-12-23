// Speech fixtures for the VAD evaluation (tools/vad/eval.ts), 16 kHz mono float32, cached in tools/vad/.cache/
// (gitignored). No paid calls: Owyn's own filler clips (public/fillers, decoded by headless Chrome) and macOS `say`
// sentences in a few voices (skipped off macOS). Noise, music and echo are synthesised in eval.ts.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const RATE = 16000;
const here = dirname(fileURLToPath(import.meta.url));
export const CACHE = join(here, '.cache');
const root = join(here, '..', '..');

const SENTENCES = [
  'Hi Owyn, what are you working on these days?',
  'Can you tell me a little bit about the art installation?',
  'I was wondering how the voice part of this actually works.',
  'What is your favourite thing to cook on a weekend?',
  'So, how long did it take to build all of this?',
  'Tell me something surprising about yourself.',
];
// slow talkers: separate phrases, joined with long pauses in eval.ts
const PHRASES = [
  ['So', 'I was thinking', 'about', 'what you said earlier'],
  ['Um', 'how do you', 'actually', 'make the face move'],
  ['Well', 'my question is', 'whether you like', 'living in Seattle'],
];
const VOICES = ['Samantha', 'Daniel', 'Karen', 'Moira', 'Fred', 'Tessa'];

export function readWav(path: string): Float32Array {
  const b = readFileSync(path);
  let p = 12;
  let fmt = { ch: 1, rate: RATE, bits: 16 };
  while (p + 8 <= b.length) {
    const id = b.toString('ascii', p, p + 4);
    const size = b.readUInt32LE(p + 4);
    if (id === 'fmt ') fmt = { ch: b.readUInt16LE(p + 10), rate: b.readUInt32LE(p + 12), bits: b.readUInt16LE(p + 22) };
    if (id === 'data') {
      if (fmt.bits !== 16 || fmt.rate !== RATE) throw new Error(`${path}: need 16 kHz PCM16, got ${fmt.rate} Hz ${fmt.bits} bit`);
      const n = Math.floor(size / 2 / fmt.ch);
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = b.readInt16LE(p + 8 + i * 2 * fmt.ch) / 32768;
      return out;
    }
    p += 8 + size + (size & 1);
  }
  throw new Error(`${path}: no data chunk`);
}

export function writeWav(path: string, x: Float32Array) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0, 'ascii');
  b.writeUInt32LE(36 + x.length * 2, 4);
  b.write('WAVEfmt ', 8, 'ascii');
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24);
  b.writeUInt32LE(RATE * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36, 'ascii');
  b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i]!)) * 32767), 44 + i * 2);
  writeFileSync(path, b);
}

/** Owyn's filler clips (public/fillers/*.mp3) decoded and resampled to 16 kHz by headless Chrome. */
async function decodeFillers(): Promise<void> {
  const dir = join(root, 'public', 'fillers');
  const files = readdirSync(dir).filter((f) => f.endsWith('.mp3'));
  if (files.every((f) => existsSync(join(CACHE, `owyn-${f.replace('.mp3', '.wav')}`)))) return;
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  try {
    const page = await browser.newPage();
    for (const f of files) {
      const b64 = readFileSync(join(dir, f)).toString('base64');
      const samples: number[] = await page.evaluate(async (data) => {
        const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
        const ctx = new OfflineAudioContext(1, 1, 16000);
        const buf = await ctx.decodeAudioData(bytes.buffer);
        return Array.from(buf.getChannelData(0));
      }, b64);
      writeWav(join(CACHE, `owyn-${f.replace('.mp3', '.wav')}`), Float32Array.from(samples));
    }
  } finally {
    await browser.close();
  }
}

function say(name: string, voice: string, text: string) {
  const out = join(CACHE, name);
  if (existsSync(out)) return;
  execFileSync('say', ['-v', voice, '-o', out, '--file-format=WAVE', '--data-format=LEI16@16000', text]);
}

export async function buildFixtures() {
  mkdirSync(CACHE, { recursive: true });
  await decodeFillers();
  if (process.platform === 'darwin') {
    SENTENCES.forEach((s, i) => say(`say-${i}.wav`, VOICES[i % VOICES.length]!, s));
    PHRASES.forEach((ps, i) => ps.forEach((p, j) => say(`slow-${i}-${j}.wav`, VOICES[(i + 2) % VOICES.length]!, p)));
  }
}

export function load(prefix: string): { name: string; x: Float32Array }[] {
  return readdirSync(CACHE)
    .filter((f) => f.startsWith(prefix) && f.endsWith('.wav'))
    .sort()
    .map((f) => ({ name: f, x: readWav(join(CACHE, f)) }));
}

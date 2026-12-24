// The lip-sync tools' test clips (the filler and greeting clips, and tools/lipsync/corpus) and their decoding
// (headless Chromium, so MP3 decodes as in the client).
import { existsSync, readFileSync } from 'node:fs';
import type { FillerManifest } from '../../shared/fillers.ts';
import type { Viseme } from '../../shared/protocol.ts';
import { wordsFromAlignment, wordsToVisemes, type Alignment } from '../../server/src/engines/visemes.ts';
import { CORPUS_DIR, CORPUS_JSON, type CorpusClip } from './corpus.ts';

/** the corpus's word timings as the character alignment they came from (spaces fill the gaps between words) */
function alignmentOf(words: CorpusClip['words']): Alignment {
  const a: Alignment = { characters: [], starts: [], ends: [] };
  const add = (c: string, start: number, end: number) => { a.characters.push(c); a.starts.push(start); a.ends.push(end); };
  words.forEach((w, i) => {
    if (i) add(' ', words[i - 1]!.end, w.start);
    const d = (w.end - w.start) / w.word.length;
    [...w.word].forEach((c, k) => add(c, w.start + k * d, w.start + (k + 1) * d));
    if (w.pause) add(',', w.end, w.end);
  });
  return a;
}

export type Clip = {
  id: string;
  /** `live`: the track is mapped from word timings by the current mapper, as for a reply; `prebaked`: the manifest's */
  set: 'live' | 'prebaked';
  path: string;
  text: string;
  track: Viseme[];
};

export function loadClips(): Clip[] {
  const m: FillerManifest = JSON.parse(readFileSync('public/fillers/manifest.json', 'utf8'));
  const pre = [...m.clips.filter((c) => c.kind !== 'breath'), ...(m.greetings ?? [])]
    .filter((c) => c.words?.length)
    .map((c): Clip => ({ id: c.id, set: 'prebaked', path: `public/fillers/${c.file}`, text: c.text, track: c.visemes }));
  const corpus: CorpusClip[] = existsSync(CORPUS_JSON) ? JSON.parse(readFileSync(CORPUS_JSON, 'utf8')) : [];
  const live = corpus.map((c): Clip => ({ id: c.id, set: 'live', path: `${CORPUS_DIR}/${c.file}`, text: c.text, track: wordsToVisemes(wordsFromAlignment(alignmentOf(c.words)).words) }));
  return [...live, ...pre];
}

export function findChrome() {
  if (process.env.OWYN_CHROME) return process.env.OWYN_CHROME;
  const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (existsSync(mac)) return mac;
  for (const linux of ['/usr/bin/google-chrome', '/usr/bin/chromium']) if (existsSync(linux)) return linux;
  return undefined; // playwright's own
}

export async function decodeAll(clips: Clip[], rate = 22050): Promise<Map<string, { rate: number; pcm: Float32Array }>> {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: findChrome() });
  const page = await browser.newPage();
  const out = new Map<string, { rate: number; pcm: Float32Array }>();
  for (const c of clips) {
    const b64 = readFileSync(c.path).toString('base64');
    const d = await page.evaluate(async ([data, r]) => {
      const bytes = Uint8Array.from(atob(data as string), (x) => x.charCodeAt(0));
      const ctx = new OfflineAudioContext(1, r as number, r as number);
      const buf = await ctx.decodeAudioData(bytes.buffer);
      return { rate: buf.sampleRate, pcm: Array.from(buf.getChannelData(0)) };
    }, [b64, rate] as const);
    out.set(c.id, { rate: d.rate, pcm: Float32Array.from(d.pcm) });
  }
  await browser.close();
  return out;
}

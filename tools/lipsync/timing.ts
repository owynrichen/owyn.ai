// How far the live track's phoneme onsets are from the forced alignment (tools/lipsync/alignments.json), per phoneme
// class, before and after the client's onset refinement (src/timing.ts).
// Usage: npx tsx tools/lipsync/timing.ts
import { readFileSync } from 'node:fs';
import { Envelope } from '../../src/lipsync.ts';
import { phoneClass, refineOnsets } from '../../src/timing.ts';
import { ALIGNMENTS, type Alignments } from './align.ts';
import { decodeAll, loadClips } from './audio.ts';

const align: Alignments = JSON.parse(readFileSync(ALIGNMENTS, 'utf8'));
const clips = loadClips().filter((c) => c.set === 'live');
const audio = await decodeAll(clips);
const errs: Record<string, { raw: number[]; refined: number[] }> = {};
for (const c of clips) {
  const a = audio.get(c.id)!;
  const env = new Envelope(a.rate);
  env.add(a.pcm);
  const refined = refineOnsets(c.track, env);
  const truth = align[c.id]!.map(([p, s]) => ({ p: p.replace(/\d$/, ''), t: s }));
  let from = 0;
  c.track.forEach((v, i) => {
    if (!v.phoneme || (i && c.track[i - 1]!.phoneme === v.phoneme && c.track[i - 1]!.viseme !== v.viseme)) return;
    // the same phoneme in the alignment, near in time and after the last match
    let best = -1;
    for (let k = from; k < truth.length; k++) if (truth[k]!.p === v.phoneme && Math.abs(truth[k]!.t - v.t) < 0.25 && (best < 0 || Math.abs(truth[k]!.t - v.t) < Math.abs(truth[best]!.t - v.t))) best = k;
    if (best < 0) return;
    from = best + 1;
    for (const key of [phoneClass(v.phoneme), 'all']) {
      const e = (errs[key] ??= { raw: [], refined: [] });
      e.raw.push((v.t - truth[best]!.t) * 1000);
      e.refined.push((refined[i]! - truth[best]!.t) * 1000);
    }
  });
}
const mean = (a: number[]) => +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(1);
console.table(Object.fromEntries(Object.entries(errs).map(([k, e]) => [k, { n: e.raw.length, 'bias ms': mean(e.raw), '|err| ms': mean(e.raw.map(Math.abs)), 'refined bias': mean(e.refined), 'refined |err|': mean(e.refined.map(Math.abs)), 'raw <=30ms %': mean(e.raw.map((x) => (Math.abs(x) <= 30 ? 100 : 0))), 'ref <=30ms %': mean(e.refined.map((x) => (Math.abs(x) <= 30 ? 100 : 0))) }])));

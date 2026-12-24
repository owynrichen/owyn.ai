// In-between shapes: does the mouth pass through something odd on its way from one sound to the next? Every ordered pair
// of sounds is held, then moved between by the client's own code (lipsync.ts, mouth.ts), and the lips are measured on the
// head's geometry: leaving the range of the two ends by more than `--least` mm, or lips running into each other, is odd.
// Usage: npx tsx tools/lipsync/blend.ts [--head <glb>] [--profile owyn] [--least 1.5]
import { DEFAULT_LIPSYNC, lipWeights, rigOf, type LipSyncOptions } from '../../src/lipsync.ts';
import { PROFILES } from '../../src/lipprofile.ts';
import { MouthDriver } from '../../src/mouth.ts';
import type { Viseme } from '../../shared/protocol.ts';
import { loadLandmarks } from './landmarks.ts';
import { loadMeshes } from './geom.ts';

const args = process.argv.slice(2);
const opt = (k: string, d: string) => (args.includes(k) ? args[args.indexOf(k) + 1]! : d);
const file = opt('--head', 'public/models/head.glb');
const least = Number(opt('--least', '1.5'));
const profile = PROFILES[opt('--profile', 'owyn')]!;
const keys = (await loadMeshes(file)).get('head')!.morphTargetDictionary!;
const o: LipSyncOptions = { ...DEFAULT_LIPSYNC, ...profile.options, profile, variation: 0, anticipationMs: 0, rig: rigOf((k) => k in keys) };
const head = await loadLandmarks(file);
const names = Object.keys(profile.shapes).filter((p) => !['B', 'M', 'V', 'Z', 'JH', 'ZH', 'D', 'G', 'NG', 'DH'].includes(p));
const HELD = 0.5;
const odd: Array<{ pair: string; what: string; mm: number }> = [];
let deepest = 0;
for (const a of names) for (const b of names) {
  if (a === b) continue;
  const item = (t: number, p: string): Viseme => ({ t, viseme: 'viseme_x', weight: 1, phoneme: p, ...(/^[AEIOU]/.test(p) ? { stress: 1 } : {}) });
  const track = [item(0, a), item(HELD, b), item(2 * HELD, b)];
  const d = new MouthDriver();
  const poses = [];
  for (let t = 0; t < 2 * HELD; t += 1 / 120) {
    d.setTarget(lipWeights(track, t, o), o.smoothMs, !!profile.flow);
    d.step(1 / 120);
    if (t >= 0.25 && t < 0.8) poses.push(head.pose({ ...d.current }));
  }
  const [s, e] = [poses[0]!, poses.at(-1)!];
  deepest = Math.min(deepest, ...poses.map((p) => p.gap));
  for (const [what, f] of [['gap', (p: typeof s) => Math.max(0, p.gap)], ['width', (p: typeof s) => p.width * 50], ['protrusion', (p: typeof s) => p.protr]] as const) {
    const y = poses.map(f);
    const over = Math.max(...y) - Math.max(f(s), f(e));
    const under = Math.min(f(s), f(e)) - Math.min(...y);
    if (over > least) odd.push({ pair: `${a} > ${b}`, what: `${what} over`, mm: +over.toFixed(1) });
    if (under > least) odd.push({ pair: `${a} > ${b}`, what: `${what} under`, mm: +under.toFixed(1) });
  }
}
odd.sort((x, y) => y.mm - x.mm);
console.log(`${file}: ${names.length * (names.length - 1)} transitions, ${new Set(odd.map((x) => x.pair)).size} leave the range of their ends by more than ${least} mm; lips cross by at most ${(-deepest).toFixed(1)} mm`);
console.table(odd.slice(0, 25));

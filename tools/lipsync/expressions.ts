// Owyn's own expressions, from his reference video: one recipe per expression he names and then performs (peak ARKit
// weights, timing, left/right, head), aggregated into tools/lipsync/owyn-expressions.json. Not the expression library
// (lipsync-spec.md section 8), only its measured values.
// Usage: npx tsx tools/lipsync/expressions.ts   (reads ~/.cache/owyn-ai/fit/expressions.json, private; reference.py)
import { readFileSync, writeFileSync } from 'node:fs';
import { CACHE, type Row } from './response.ts';

/** what he called each one, and when he held it (s): after the name, before the next one */
const TAKES: Array<[string, number, number, string?]> = [
  ['warm smile', 2.4, 5.7], ['polite smile', 7.2, 10], ['amused', 12.6, 15.4, 'laughing before it'], ['big grin', 16.8, 19.5],
  ['interested', 21.4, 24.7], ['thinking', 28.9, 30.3, 'take interrupted: only its end counts, timing unknown'], ['considering', 31.4, 34.9],
  ['skeptical', 35.8, 38.4], ['confused', 40, 42.5], ['sad', 43.3, 46.6], ['sheepish', 47.7, 51.4], ['proud', 52.5, 55.8],
  ['determined', 58.5, 61.1], ['encouraging listener', 64.8, 68.6], ['nostalgic', 70, 75], ['agreement', 77.3, 78.8], ['gentle disagreement', 82.6, 86.3],
];
const rows = (JSON.parse(readFileSync(`${CACHE}/expressions.json`, 'utf8')) as Array<Row | null>).filter((r) => r !== null);
const names = Object.keys(rows[0]!.bs);
const face = names.filter((k) => !/^eye(Look|Blink)/.test(k));
const q = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))]!;
const n = (x: number, d = 2) => +x.toFixed(d);
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const rest = Object.fromEntries(names.map((k) => [k, q(rows.map((r) => r.bs[k]!), 0.2)]));
const restRot = [0, 1, 2].map((k) => q(rows.map((r) => r.rot[k]!), 0.5));
const value = (i: number, k: string) => mean([-2, -1, 0, 1, 2].map((d) => rows[Math.max(0, Math.min(rows.length - 1, i + d))]!.bs[k]!)) - rest[k]!;

/** back-and-forth of an angle: swing (peak to peak, median) and cycles per second */
function shake(y: number[], seconds: number) {
  const turns: number[] = [];
  let dir = 0;
  let last = y[0]!;
  for (const v of y) {
    if (dir >= 0 && v < last - 1.5) { turns.push(last); dir = -1; last = v; } else if (dir <= 0 && v > last + 1.5) { turns.push(last); dir = 1; last = v; } else if (dir >= 0 ? v > last : v < last) last = v;
  }
  const swings = turns.slice(1).map((v, i) => Math.abs(v - turns[i]!));
  return swings.length < 2 ? null : { swingDeg: n(q(swings, 0.5), 1), hz: n(swings.length / 2 / seconds, 1) };
}

const out = TAKES.map(([name, from, to, note]) => {
  const idx = rows.flatMap((r, i) => (r.t >= from && r.t <= to ? [i] : []));
  // the expression's own shape: its most active fifth
  const strength = (i: number) => Math.sqrt(face.reduce((s, k) => s + value(i, k) ** 2, 0));
  const act = idx.map(strength);
  const best = idx.filter((_, j) => act[j]! >= q(act, 0.8));
  const w = Object.fromEntries(names.map((k) => [k, mean(best.map((i) => value(i, k)))]));
  const shape = mean(best.map(strength)) || 1;
  // how much of that shape each frame has (also before and after the window, for its rise and fall)
  const like = (i: number) => face.reduce((s, k) => s + value(i, k) * w[k]!, 0) / (shape * shape);
  const peak = best.reduce((a, b) => (like(b) > like(a) ? b : a));
  const walk = (dir: 1 | -1, level: number) => { let i = peak; while (rows[i + dir] && like(i) > level && Math.abs(rows[i]!.t - rows[peak]!.t) < 5) i += dir; return rows[i]!.t; };
  const ms = (a: number, b: number) => Math.round((b - a) * 100) * 10;
  const angles = [0, 1, 2].map((k) => idx.map((i) => rows[i]!.rot[k]! - restRot[k]!));
  const head = { yawDeg: n(q(angles[0]!, 0.5), 0), pitchDownDeg: n(q(angles[1]!, 0.5), 0), rollDeg: n(q(angles[2]!, 0.5), 0) };
  const shown = (k: string) => Math.max(w[k]!, w[k.replace('Left', 'Right')] ?? 0, w[k.replace('Right', 'Left')] ?? 0) >= 0.08;
  return {
    name, ...(note ? { note } : {}),
    weights: Object.fromEntries(Object.entries(w).filter(([k, v]) => face.includes(k) && v >= 0.005 && shown(k)).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, n(v)])),
    gaze: Object.fromEntries(Object.entries(w).filter(([k, v]) => /^eyeLook/.test(k) && v >= 0.15).map(([k, v]) => [k, n(v)])),
    ...(note?.includes('timing unknown') ? {} : { onsetMs: ms(walk(-1, 0.25), walk(-1, 0.8)), holdMs: ms(walk(-1, 0.8), walk(1, 0.8)), releaseMs: ms(walk(1, 0.8), walk(1, 0.25)) }),
    head, nod: shake(angles[1]!, to - from), shakeSide: shake(angles[0]!, to - from),
  };
});
const smiles = out.filter((x) => (x.weights.mouthSmileLeft ?? 0) > 0.4);
const lr = (k: string) => ({ left: n(mean(smiles.map((x) => x.weights[`${k}Left`] ?? 0))), right: n(mean(smiles.map((x) => x.weights[`${k}Right`] ?? 0))) });
const report = {
  note: 'One take each, MediaPipe Face Landmarker weights over his resting face. Left/Right are his own. cheekSquint, noseSneer and cheekPuff always read 0. Head: yaw towards his left, pitch down, roll towards his right shoulder.',
  smiles: { mouthSmile: lr('mouthSmile'), mouthUpperUp: lr('mouthUpperUp'), eyeSquint: lr('eyeSquint') }, expressions: out,
};
writeFileSync('tools/lipsync/owyn-expressions.json', JSON.stringify(report, null, 1) + '\n');
for (const x of out) console.log(x.name.padEnd(21), Object.entries(x.weights).slice(0, 9).map(([k, v]) => `${k} ${v}`).join(', '), '| gaze', JSON.stringify(x.gaze), `| ${x.onsetMs}/${x.holdMs}/${x.releaseMs}`, JSON.stringify(x.head), 'nod', JSON.stringify(x.nod), 'shake', JSON.stringify(x.shakeSide));
console.log(JSON.stringify(report.smiles));

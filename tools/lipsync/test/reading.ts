// A made-up reading in the place of Owyn's private one (~/.cache/owyn-ai/fit): three script lines with their alignment,
// a WAV that is loud while they are spoken, MediaPipe rows that move with the sounds, and a small response model.
import * as vfs from '../../test/vfs.ts';
import { CACHE, FEATURES, featuresOf, KEYS, type Row } from '../response.ts';

export const LINES = ['P AA1 M AH0 F OW1 T', 'CH UW1 TH AH0 W IY1', 'B AA1 V AH0 SH OW1'];
const PHONE = 0.12;
const GAP = 1.2;

export function script() {
  const phones: Array<[number, number, string]> = [];
  const words: Array<[number, number, string]> = [[0, 1, '']];
  let t = 1;
  for (const line of LINES) {
    const start = t;
    for (const p of line.split(' ')) phones.push([t, (t += PHONE), p]);
    words.push([start, t, 'word']);
    phones.push([t, (t += GAP), 'sil']);
  }
  return { phones, words, seconds: t };
}

/** how the lips stand on a sound, in MediaPipe's eye-distance units */
const shapeOf = (p: string) => {
  if (/^[PBM]$/.test(p)) return { gap: 0, width: 0, pucker: 0 };
  if (/^(OW|UW|W)/.test(p)) return { gap: 0.15, width: -0.15, pucker: 0.6 };
  if (/^(AA|IY)/.test(p)) return { gap: /1$/.test(p) ? 0.35 : 0.2, width: 0.05, pucker: 0 };
  return { gap: /[A-Z]/.test(p) && p !== 'sil' ? 0.1 : 0, width: 0, pucker: 0 };
};

export function row(t: number, s = { gap: 0, width: 0, pucker: 0 }, bs: Record<string, number> = {}) {
  const wobble = 0.004 * Math.sin(t * 37);
  return {
    t,
    bs: {
      jawOpen: s.gap + wobble, mouthPucker: s.pucker, mouthRollLower: 0.05, mouthRollUpper: 0.05, mouthFunnel: s.pucker / 2,
      mouthPressLeft: 0.1, mouthPressRight: 0.1, mouthSmileLeft: 0.2 + wobble, mouthSmileRight: 0.15, mouthDimpleLeft: 0.1, mouthDimpleRight: 0.1,
      mouthLowerDownLeft: s.gap, mouthLowerDownRight: s.gap, browOuterUpLeft: 0.1, browOuterUpRight: 0.1, browInnerUp: t % 2 > 1 ? 0.7 : 0.2,
      ...bs,
    } as Record<string, number>,
    rot: [2 * Math.sin(t), 3 * Math.sin(2 * t), Math.sin(3 * t)],
    pos: [0, 0, 0],
    cornerL: [0.5 + 0.02 * Math.sin(t * 5), 0.01 * Math.cos(t * 4)],
    cornerR: [-0.5 - 0.01 * Math.sin(t * 5), 0.008 * Math.cos(t * 4)],
    browL: 0.3 + 0.02 * Math.sin(t * 2),
    browR: 0.3 + 0.02 * Math.sin(t * 2.2),
    browIn: 0.2,
    gap: 0.05 + s.gap + wobble,
    width: 1 + s.width + wobble,
    outer: 0.3 + s.gap,
    up: 0.2 - s.gap / 4,
    chin: 1 + s.gap,
    corner: -1.8 - s.pucker / 10,
    upper: -1.7 - s.pucker / 15,
    lower: -2.2 - s.gap,
  };
}

function wav(seconds: number, loud: (t: number) => boolean) {
  const n = Math.round(seconds * 16000);
  const b = Buffer.alloc(44 + n * 2);
  b.write('data', 36);
  for (let i = 0; i < n; i++) b.writeInt16LE(loud(i / 16000) ? Math.round(3000 * Math.sin(i / 5)) : 0, 44 + i * 2);
  return b;
}

/** lip channels move the features they should: the jaw opens, pucker narrows */
export function response() {
  const x = KEYS.map((_, i) => KEYS.map((__, j) => (i === j ? 0.6 : 0)));
  const effect: Record<string, Partial<Record<(typeof FEATURES)[number], number>>> = {
    jawOpen: { gap: 0.5, chin: 0.4, jawOpen: 0.5, lower: -0.5 }, lipRound: { width: -0.2 }, mouthPucker: { mouthPucker: 0.8, width: -0.2 },
    lipSpread: { width: 0.15 }, lipUpperUp: { up: 0.1 }, lipLowerDown: { outer: 0.1 }, lipClosed: { gap: -0.2 },
    lipDrop: { corner: -0.15, upper: -0.1 }, lipCover: { lower: 0.1, gap: -0.1 },
  };
  const alpha = KEYS.map((k) => FEATURES.map((f) => effect[k]?.[f] ?? 0));
  const mean = FEATURES.map((f) => (f === 'width' ? 1 : 0.1));
  return { x, alpha, mean, neutral: [...mean] };
}

export function readingInVfs() {
  const { phones, words, seconds } = script();
  vfs.put(`${CACHE}/script.json`, { tiers: { phones: { entries: phones }, words: { entries: words } } });
  vfs.put(`${CACHE}/script.wav`, wav(seconds, (t) => phones.some(([s, e, p]) => p !== 'sil' && t >= s && t <= e)));
  const rows = Array.from({ length: Math.floor(seconds * 30) }, (_, i) => {
    const t = i / 30;
    const p = phones.find(([s, e]) => t >= s && t < e)?.[2] ?? 'sil';
    return row(t, shapeOf(p));
  });
  // MediaPipe finds no face in some frames
  vfs.put(`${CACHE}/reading.json`, [null, ...rows]);
  vfs.put(`${CACHE}/response-b11.json`, response());
  vfs.put(`${CACHE}/response.json`, response());
  // the same mouth as the overlay would hand it over, one frame without a face
  vfs.put(`${CACHE}/overlay-head-owyn-b15.json`, { ...response(), his: rows.map((r, i) => (i === 3 ? null : featuresOf(r as Row))), t: rows.map((r) => r.t), rest: [0, 2, 4, 6] });
  return { phones, seconds, rows };
}

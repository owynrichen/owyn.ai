// Live Link Face's CSV (its ARKit mode, not MetaHuman Animator): one row per frame, `Timecode,BlendShapeCount,EyeBlinkLeft,...`
// with Apple's names capitalised, then head and eye angles. Read as blendshape rows on the take's clock.
import type { Row } from './score.ts';

/** hh:mm:ss:ff.sss (or ;ff) in seconds, at `fps` timecode frames a second */
export function timecode(s: string, fps: number): number {
  const m = /^(\d+):(\d+):(\d+)[:;](\d+(?:\.\d+)?)$/.exec(s.trim());
  if (!m) throw new Error(`not a timecode: ${s}`);
  return +m[1]! * 3600 + +m[2]! * 60 + +m[3]! + +m[4]! / fps;
}

/** `offset`: seconds from the video's first frame to the CSV's */
export function parseArkit(csv: string, fps = 60, offset = 0): Row[] {
  const lines = csv.trim().split(/\r?\n/);
  const head = lines[0]!.split(',').map((h) => h.trim());
  if (head[0] !== 'Timecode' || !head.includes('JawOpen')) throw new Error('not a Live Link Face blendshape CSV');
  const names = head.map((h) => (/^(Timecode|BlendShapeCount|Head|LeftEye|RightEye)/.test(h) ? null : h[0]!.toLowerCase() + h.slice(1)));
  let t0: number | null = null;
  return lines.slice(1).flatMap((l) => {
    const c = l.split(',');
    if (c.length < head.length) return []; // a frame without a face
    let t = timecode(c[0]!, fps);
    t0 ??= t;
    if (t < t0) t += 24 * 3600; // over midnight
    return [{ t: +(t - t0 + offset).toFixed(4), bs: Object.fromEntries(names.flatMap((n, i) => (n ? [[n, Number(c[i])]] : []))) }];
  });
}

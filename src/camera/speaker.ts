// Who is talking, among the faces in view. One microphone can't tell voices apart, so this correlates over time:
// the face whose mouth moves while the VAD hears speech is the speaker. Inputs are a mouth-openness number per face
// (inner-lip gap over face height, from the Face Landmarker; nothing else about the face) and the VAD's speech flag.
// - activity: the spread (standard deviation) of a face's mouth openness over the last `windowS`, 0..1 (a talking
//   mouth opens and closes several times a second; a still, smiling or open mouth barely changes);
// - evidence: per face, rises with activity while the VAD hears speech (falls for a still mouth then), falls when the
//   mouth moves in silence (chewing, a silent laugh, mouthing along) and decays toward 0 over `decayS`;
// - score = evidence / 2 + activity while there's speech; the speaker changes once another face has led on score,
//   and moved its mouth, for `switchS` (hysteresis);
// - no mouth data (one face, the landmarker off or still loading): the closest face, as before (source 'size').
// Pure: callers pass `now` in seconds.

export type SpeakerConfig = {
  /** seconds of mouth samples per activity estimate */
  windowS: number;
  /** openness standard deviation that counts as full activity (1.0) */
  fullStd: number;
  /** activity below this is a still mouth */
  minActivity: number;
  /** a new speaker must lead for this long, seconds */
  switchS: number;
  /** evidence time constant, seconds */
  decayS: number;
};

export const DEFAULT_SPEAKER: SpeakerConfig = { windowS: 0.6, fullStd: 0.018, minActivity: 0.25, switchS: 0.25, decayS: 1.5 };

export type SpeakerFace = { id: number; w: number };
export type SpeakerEstimate = { id: number | null; source: 'mouth' | 'size' | 'none'; confidence: number };

export class SpeakerEstimator {
  /** per face: activity 0..1 (the debug meter) */
  activity = new Map<number, number>();
  /** per face: speech evidence (debug) */
  evidence = new Map<number, number>();
  current: SpeakerEstimate = { id: null, source: 'none', confidence: 0 };
  private samples = new Map<number, Array<{ t: number; open: number }>>();
  private lastAt = -1;
  private pending: { id: number; since: number } | null = null;

  constructor(public o: SpeakerConfig = DEFAULT_SPEAKER) {}

  /** A mouth-openness sample for face `id` (inner-lip gap / face height). */
  mouth(now: number, id: number, open: number) {
    const s = this.samples.get(id) ?? [];
    s.push({ t: now, open });
    while (s.length && now - s[0]!.t > this.o.windowS) s.shift();
    this.samples.set(id, s);
  }

  private activityOf(now: number, id: number): number | null {
    const s = (this.samples.get(id) ?? []).filter((x) => now - x.t <= this.o.windowS);
    if (s.length < 3) return null;
    const mean = s.reduce((a, x) => a + x.open, 0) / s.length;
    const sd = Math.sqrt(s.reduce((a, x) => a + (x.open - mean) ** 2, 0) / s.length);
    return Math.min(1, sd / this.o.fullStd);
  }

  /** `speech`: the VAD hears the visitor(s) now. Call every frame (or at least at each mouth sample). */
  update(now: number, faces: SpeakerFace[], speech: boolean): SpeakerEstimate {
    const dt = this.lastAt < 0 ? 0 : Math.min(0.25, Math.max(0, now - this.lastAt));
    this.lastAt = now;
    const ids = new Set(faces.map((f) => f.id));
    for (const id of [...this.samples.keys()]) if (!ids.has(id)) this.samples.delete(id);
    for (const m of [this.activity, this.evidence]) for (const id of [...m.keys()]) if (!ids.has(id)) m.delete(id);
    if (!faces.length) return (this.current = { id: null, source: 'none', confidence: 0 });

    const decay = Math.exp(-dt / this.o.decayS);
    let withMouth = 0;
    for (const f of faces) {
      const a = this.activityOf(now, f.id);
      if (a === null) {
        this.activity.delete(f.id);
        continue;
      }
      withMouth++;
      this.activity.set(f.id, a);
      const e = (this.evidence.get(f.id) ?? 0) * decay;
      const moving = a >= this.o.minActivity ? a : 0;
      this.evidence.set(f.id, Math.max(-1, Math.min(1, e + dt * (speech ? 3 * moving - 1 : -1.5 * moving))));
    }
    const largest = faces.reduce((a, b) => (b.w > a.w ? b : a));
    if (faces.length === 1) {
      this.pending = null;
      return (this.current = { id: largest.id, source: withMouth ? 'mouth' : 'size', confidence: 1 });
    }
    if (!withMouth) {
      this.pending = null;
      return (this.current = { id: largest.id, source: 'size', confidence: 0.3 });
    }

    // score: evidence (history) plus, while there's speech, the mouth activity right now
    const ev = (id: number) => 0.5 * (this.evidence.get(id) ?? 0) + (speech ? (this.activity.get(id) ?? 0) : 0);
    const best = faces.reduce((a, b) => (ev(b.id) > ev(a.id) ? b : a));
    const cur = this.current.source === 'mouth' && this.current.id !== null && ids.has(this.current.id) ? this.current.id : null;
    const others = faces.filter((f) => f.id !== best.id).map((f) => ev(f.id));
    const confidence = Math.max(0, Math.min(1, (ev(best.id) - Math.max(0, ...others)) / 0.5));
    if (cur === null) {
      // nobody chosen yet: the first face with positive evidence, else the closest
      this.pending = null;
      if (ev(best.id) > 0.05) return (this.current = { id: best.id, source: 'mouth', confidence });
      return (this.current = { id: largest.id, source: 'size', confidence: 0.3 });
    }
    // switch only to a face that leads, is moving its mouth while there's speech, and keeps that up for switchS
    const challenger = best.id !== cur && speech && (this.activity.get(best.id) ?? 0) >= this.o.minActivity && ev(best.id) > ev(cur) + 0.05;
    if (!challenger) this.pending = null;
    else if (this.pending?.id !== best.id) this.pending = { id: best.id, since: now };
    else if (now - this.pending.since >= this.o.switchS) {
      this.pending = null;
      return (this.current = { id: best.id, source: 'mouth', confidence });
    }
    return (this.current = { id: cur, source: 'mouth', confidence: Math.max(0, Math.min(1, (ev(cur) - Math.max(0, ...faces.filter((f) => f.id !== cur).map((f) => ev(f.id)))) / 0.5)) });
  }
}

/** Mouth openness from Face Landmarker points (normalised x/y): inner-lip gap (13-14) over face height (10-152). */
export function mouthOpenness(pts: ReadonlyArray<{ x: number; y: number }>, aspect = 1): number {
  const p = (i: number) => pts[i];
  const a = p(13), b = p(14), top = p(10), chin = p(152);
  if (!a || !b || !top || !chin) return 0;
  const d = (u: { x: number; y: number }, v: { x: number; y: number }) => Math.hypot((u.x - v.x) * aspect, u.y - v.y);
  const h = d(top, chin);
  return h > 1e-4 ? d(a, b) / h : 0;
}

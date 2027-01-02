// Filler policy: while a voice reply is being prepared, a short pre-baked clip in Owyn's voice ("hmm", "so...") covers
// the wait if the real audio is late, and a longer one ("give me a second...") if it is very late. Client-side so it
// can act with zero network delay; the server's turn messages gate it (docs/architecture/client.md, Fillers).
import { asset } from './assets';
import type { FillerClip, FillerManifest } from '../shared/fillers';
import type { ServiceState } from '../shared/protocol';

export type FillerOptions = {
  /** ms after the end of speech before a short filler may play */
  shortAfterMs: number;
  /** ms after the end of speech before a short filler may play once the server said the reply is slow (turn.slow) */
  shortHintMs: number;
  /** ms after the end of speech before a long ("considering") filler may play */
  longAfterMs: number;
  /** most fillers in one turn */
  maxPerTurn: number;
  /** recent clips not reused */
  noRepeat: number;
  /** utterances with at least this much speech (seconds) may get an `early` clip before the transcript arrives */
  earlySpeechSeconds: number;
};

// all from the true end of speech (the VAD's last speech frame). Phase 2 replies start ~1.5-2 s after it, slow ones
// (the LLM first-token fallback) ~3-3.6 s: a short acknowledgement at ~750 ms once the server says the reply isn't
// close (turn.slow), otherwise at 1.8 s; a long one from 2.5 s. FILLER_SHORT_AFTER_MS, FILLER_SHORT_HINT_MS and
// FILLER_LONG_AFTER_MS override these from the server (docs/architecture/client.md, Fillers)
export const DEFAULT_FILLER_OPTIONS: FillerOptions = { shortAfterMs: 1800, shortHintMs: 750, longAfterMs: 2500, maxPerTurn: 2, noRepeat: 3, earlySpeechSeconds: 0.6 };

/** ?fillers=0 turns them off, ?fillers=<ms> sets the short threshold (for trying it out). */
export function fillerOptionsFrom(param: string | null): FillerOptions | null {
  if (param === '0' || param === 'off') return null;
  const ms = Number(param);
  return param && Number.isFinite(ms) && ms > 0 ? { ...DEFAULT_FILLER_OPTIONS, shortAfterMs: ms } : DEFAULT_FILLER_OPTIONS;
}

/**
 * Pure turn-by-turn decision logic (no audio, no clock of its own: callers pass `now` in ms).
 * Before the final transcript (STT often takes 1-2 s) only noncommittal `early` clips may play, and only after a real
 * utterance; a non-empty transcript opens the whole library, an empty one ends the turn. It stops for good on a voice command, the first real audio, turn.end, an interrupt or an error.
 */
/** clips that don't belong after sad or serious news */
const CHEERFUL = /good|interesting/i;

export class FillerScheduler {
  private start = -1;
  private eligible = false;
  private early = false;
  private done = true;
  private played: FillerClip[] = [];
  private recent: string[] = [];
  private busyUntil = 0;
  private slow = false;
  private lookup = false;
  /** a sad or serious turn: no clip that sounds pleased */
  somber = false;

  constructor(
    private clips: FillerClip[],
    public o: FillerOptions = DEFAULT_FILLER_OPTIONS,
    private rand: () => number = Math.random,
  ) {}

  setClips(clips: FillerClip[]) {
    this.clips = clips;
  }

  /**
   * The visitor's utterance was sent; `endOfSpeech` is when they really stopped talking (thresholds count from there).
   * Typed turns and degraded service never get fillers.
   */
  begin(endOfSpeech: number, opts: { voice: boolean; service: ServiceState; speechSeconds?: number }) {
    this.start = endOfSpeech;
    this.slow = false;
    this.lookup = false;
    this.eligible = false;
    this.early = (opts.speechSeconds ?? 0) >= this.o.earlySpeechSeconds;
    this.played = [];
    this.busyUntil = 0;
    this.done = !opts.voice || opts.service !== 'normal';
  }

  /** transcript.final: an empty one means nothing will be said. */
  transcript(text: string) {
    if (this.done) return;
    if (text.trim()) this.eligible = true;
    else this.done = true;
  }

  /** turn.slow: the server says the reply is not close, so the short filler may start from `shortHintMs`. */
  slowHint() {
    this.slow = true;
  }

  /** turn.slow reason `tool`: the server is looking something up; a `lookup` clip plays next, if there is one. */
  lookupHint() {
    this.lookup = true;
    this.slow = true;
  }

  /** ui.command, first real audio, turn.end, interrupt, error, disconnect. */
  cancel() {
    this.done = true;
  }

  get active() {
    return !this.done;
  }

  /** The clip to start now, if any (never while the previous one plays, so fillers don't stack). */
  tick(now: number): FillerClip | null {
    if (this.done || !(this.eligible || this.early) || now < this.busyUntil) return null;
    const waited = now - this.start;
    let pool: FillerClip[];
    const lookups = this.clips.filter((c) => c.kind === 'lookup');
    if (this.lookup && lookups.length && !this.played.some((c) => c.kind === 'lookup')) {
      // a lookup clip may be one more than maxPerTurn: it says why the wait is long
      pool = lookups;
    } else if (this.played.length >= this.o.maxPerTurn) return null;
    else if (waited >= this.o.longAfterMs && !this.played.some((c) => c.kind !== 'short')) pool = this.clips.filter((c) => c.kind === 'long' || c.kind === 'breath');
    else if (waited >= (this.slow ? Math.min(this.o.shortHintMs, this.o.shortAfterMs) : this.o.shortAfterMs) && !this.played.length) pool = this.clips.filter((c) => c.kind === 'short');
    else return null;
    if (!this.eligible) pool = pool.filter((c) => c.early);
    if (this.somber) pool = pool.filter((c) => !CHEERFUL.test(c.text));
    if (!pool.length) return null;
    const fresh = pool.filter((c) => !this.recent.includes(c.id));
    const from = fresh.length ? fresh : pool.filter((c) => c.id !== this.recent.at(-1));
    if (!from.length) return null;
    const clip = from[Math.floor(this.rand() * from.length)]!;
    this.played.push(clip);
    this.recent = [...this.recent, clip.id].slice(-this.o.noRepeat);
    // a gap after each clip so the second one never follows straight on
    this.busyUntil = now + clip.duration * 1000 + 600;
    return clip;
  }
}

/** Fetches the manifest and every clip's bytes (small: about 70 KB in all); can run before the first tap. */
export async function fetchFillers(base = '/fillers/'): Promise<{ manifest: FillerManifest; data: Map<string, ArrayBuffer> }> {
  const res = await fetch(asset(`${base}manifest.json`));
  if (!res.ok) throw new Error(`fillers: HTTP ${res.status}`);
  const manifest = (await res.json()) as FillerManifest;
  const data = new Map<string, ArrayBuffer>();
  await Promise.all(
    manifest.clips.map(async (c) => {
      try {
        const r = await fetch(asset(base + c.file));
        if (r.ok) data.set(c.id, await r.arrayBuffer());
      } catch (err) {
        console.info('filler unavailable:', c.id, err);
      }
    }),
  );
  return { manifest, data };
}

/** Decodes every clip up front (after the first tap: decoding needs the AudioContext), so playback is instant. */
export async function loadFillers(ctx: AudioContext, fetched: ReturnType<typeof fetchFillers> = fetchFillers()): Promise<{ clips: FillerClip[]; buffers: Map<string, AudioBuffer> }> {
  const { manifest: m, data: bytes } = await fetched;
  const buffers = new Map<string, AudioBuffer>();
  await Promise.all(
    m.clips.map(async (c) => {
      try {
        const raw = bytes.get(c.id);
        if (!raw) return;
        const data = raw.slice(0); // decodeAudioData detaches its input
        // callback form too: older iOS Safari has no promise-returning decodeAudioData
        const buf = await new Promise<AudioBuffer>((ok, fail) => {
          const p = ctx.decodeAudioData(data, ok, fail);
          if (p) p.then(ok, fail);
        });
        buffers.set(c.id, buf);
      } catch (err) {
        console.info('filler unavailable:', c.id, err);
      }
    }),
  );
  return { clips: m.clips.filter((c) => buffers.has(c.id)), buffers };
}

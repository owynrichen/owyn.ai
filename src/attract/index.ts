// Attract mode (the installation, optionally the web with the camera on): when the camera sees someone walk up and
// stay, Owyn greets them with a pre-baked clip in his voice and a greeting face, looks at them, and (kiosk only) opens
// the mic; one gentle nudge if nobody speaks, then back to idle. Nobody there: the slower "waiting" idle.
// Face presence only, from the camera's face boxes: no identification, nothing stored (docs/architecture/security.md).
import { asset } from '../assets';
import type { GreetingClip, FillerManifest } from '../../shared/fillers';
import type { ConvState } from '../state';
import type { FaceBox } from '../camera/mapping';
import { DEFAULT_PRESENCE, Presence, type PresenceConfig, type PresenceTrack } from './presence';
import { DEFAULT_HANDOFF, GreetingPicker, Handoff, type HandoffConfig } from './greetings';

export { Presence, DEFAULT_PRESENCE, type PresenceConfig } from './presence';
export { GreetingPicker, Handoff, dayPart } from './greetings';

export type AttractConfig = {
  /** ?attract=1 (or the panel toggle): on whenever the camera is on */
  enabled: boolean;
  /** ?camera=1&attract=1: the installation kiosk; starts without a tap if autoplay is allowed and opens the mic */
  kiosk: boolean;
  presence: PresenceConfig;
  handoff: HandoffConfig;
};

const num = (v: string | null, fallback: number, min: number, max: number) => {
  const n = v === null || v === '' ? NaN : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/**
 * ?attract=1 turns it on (with the camera); ?attractdwell= (s), ?attractcool= (global cooldown, s),
 * ?attracttrackcool= (per-person, s), ?attractleave= (s), ?attractwait= (s before the nudge / giving up),
 * ?attractnudge=0 (no nudge), ?attractminw= / ?attractmaxw= (distance band as face box width, 0..1).
 */
export function attractConfigFrom(params: URLSearchParams): AttractConfig {
  const p = DEFAULT_PRESENCE;
  const enabled = params.get('attract') === '1';
  return {
    enabled,
    kiosk: enabled && params.get('camera') === '1',
    presence: {
      ...p,
      dwellS: num(params.get('attractdwell'), p.dwellS, 0.2, 10),
      globalCooldownS: num(params.get('attractcool'), p.globalCooldownS, 0, 3600),
      trackCooldownS: num(params.get('attracttrackcool'), p.trackCooldownS, 0, 3600),
      leaveS: num(params.get('attractleave'), p.leaveS, 0.5, 120),
      minW: num(params.get('attractminw'), p.minW, 0.01, 1),
      maxW: num(params.get('attractmaxw'), p.maxW, 0.01, 1),
    },
    handoff: { waitS: num(params.get('attractwait'), DEFAULT_HANDOFF.waitS, 2, 120), nudge: params.get('attractnudge') !== '0' },
  };
}

export type AttractDeps = {
  cameraOn(): boolean;
  tracks(): Array<{ id: number; box: FaceBox }>;
  /** hold eye contact on this track */
  prefer(id: number): void;
  /** plays a clip now; returns its length in seconds (0: couldn't) */
  play(clip: GreetingClip): number;
  greetFace(kind: 'greet' | 'nudge'): void;
  setWaiting(on: boolean): void;
  state(): ConvState;
  /** a reply is pending or playing */
  busy(): boolean;
  /** kiosk: open the mic hands-free after the greeting */
  openMic(): void;
};

export class AttractController {
  presence: Presence;
  handoff: Handoff;
  picker = new GreetingPicker([]);
  enabled: boolean;
  private target: number | null = null;
  private lastClip = '';
  private waiting = false;

  constructor(
    public cfg: AttractConfig,
    private d: AttractDeps,
  ) {
    this.presence = new Presence(cfg.presence);
    this.handoff = new Handoff(cfg.handoff);
    this.enabled = cfg.enabled;
  }

  setClips(clips: GreetingClip[]) {
    this.picker.setClips(clips);
  }

  /** Per frame; `now` in seconds, `hour` local (time-of-day greetings). */
  tick(now: number, hour = new Date().getHours()) {
    const s = this.d.state();
    if (!this.enabled || !this.d.cameraOn() || s === 'intro') {
      this.handoff.cancel();
      this.setWaiting(false);
      this.presence.state = 'idle';
      return;
    }
    const raw = this.d.tracks();
    const tracks: PresenceTrack[] = raw.map((t) => ({ id: t.id, w: t.box.w, cx: t.box.x + t.box.w / 2, yaw: t.box.yaw }));
    const conversing = s !== 'idle' || this.d.busy();
    // the visitor started talking (or typing): the hand-off is done
    if (this.handoff.active && this.handoff.phase !== 'greeting' && this.handoff.phase !== 'nudging' && conversing) this.handoff.engaged();
    if (this.handoff.active && s === 'hearing') this.handoff.engaged();

    const g = this.presence.update(now, tracks, { conversing: conversing && !this.handoff.active, greeting: this.handoff.active });
    if (g) {
      const clip = this.picker.pick('greet', g.group, hour);
      this.target = g.target;
      this.d.prefer(g.target);
      this.d.greetFace('greet');
      const dur = clip ? this.d.play(clip) : 0;
      this.lastClip = clip && dur ? clip.id : '(no clip)';
      this.handoff.start(now, dur || 1.2);
    }
    if (this.handoff.active && this.target !== null && raw.some((t) => t.id === this.target)) this.d.prefer(this.target);

    switch (this.handoff.tick(now)) {
      case 'listen':
        if (this.cfg.kiosk) this.d.openMic();
        break;
      case 'nudge': {
        // only if someone is still there
        const clip = raw.length ? this.picker.pick('nudge', raw.length, hour) : null;
        const dur = clip ? this.d.play(clip) : 0;
        if (dur) {
          this.d.greetFace('nudge');
          this.lastClip = clip!.id;
          this.handoff.nudgeStarted(now, dur);
        } else this.handoff.cancel();
        break;
      }
    }
    this.setWaiting(!raw.length && !conversing && !this.handoff.active);
  }

  private setWaiting(on: boolean) {
    if (on === this.waiting) return;
    this.waiting = on;
    this.d.setWaiting(on);
  }

  /** the ?debug=1 line: presence state, hand-off, dwell timers, who was greeted */
  debugLine(now: number): string {
    if (!this.enabled) return 'attract off';
    const dwell = [...this.presence.dwell].map(([id, s]) => `#${id} ${s.toFixed(1)}s`).join(' ') || '-';
    const lg = this.presence.lastGreet;
    const greeted = lg ? `#${lg.target}${lg.ids.length > 1 ? ` +${lg.ids.length - 1}` : ''} "${this.lastClip}" ${Math.round(now - lg.at)}s ago` : '-';
    const ho = this.handoff.active ? ` ${this.handoff.phase} ${this.handoff.left(now).toFixed(1)}s` : '';
    return `attract ${this.presence.state}${ho}${this.waiting ? ' (waiting idle)' : ''}  dwell ${dwell}  greeted ${greeted}  cooldown ${Math.round(this.presence.cooldownLeft(now))}s${this.cfg.kiosk ? '  kiosk' : ''}`;
  }
}

/** Fetches and decodes the greeting clips (about 85 KB); only when attract mode is on. */
export async function loadGreetings(ctx: AudioContext, base = '/fillers/'): Promise<{ clips: GreetingClip[]; buffers: Map<string, AudioBuffer> }> {
  const res = await fetch(asset(`${base}manifest.json`));
  if (!res.ok) throw new Error(`greetings: HTTP ${res.status}`);
  const m = (await res.json()) as FillerManifest;
  const buffers = new Map<string, AudioBuffer>();
  await Promise.all(
    (m.greetings ?? []).map(async (c) => {
      try {
        const r = await fetch(asset(base + c.file));
        if (!r.ok) return;
        const data = await r.arrayBuffer();
        const buf = await new Promise<AudioBuffer>((ok, fail) => {
          const pr = ctx.decodeAudioData(data, ok, fail);
          if (pr) pr.then(ok, fail);
        });
        buffers.set(c.id, buf);
      } catch (err) {
        console.info('greeting unavailable:', c.id, err);
      }
    }),
  );
  return { clips: (m.greetings ?? []).filter((c) => buffers.has(c.id)), buffers };
}

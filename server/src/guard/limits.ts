// Admission and rate limits for sessions and turns, in memory (one replica). The clock is injectable for tests.

export type LimitOptions = {
  sessionsPerIp: number;
  maxSessions: number;
  turnsPerIpPerHour: number;
  /** audio sent to speech-to-text, whether or not it became a turn */
  audioSecondsPerIpPerHour: number;
};

export type Rejection = 'sessions_per_ip' | 'max_sessions' | 'turns_per_ip' | 'audio_per_ip';

const HOUR = 3_600_000;

/** At most `max` events per key in a sliding hour. */
export class HourlyCap {
  private at = new Map<string, number[]>();

  constructor(private max: number, private now: () => number = Date.now) {}

  private live(key: string) {
    const t = this.now();
    return (this.at.get(key) ?? []).filter((x) => t - x < HOUR);
  }

  has(key: string) {
    return this.live(key).length < this.max;
  }

  add(key: string) {
    this.at.set(key, [...this.live(key), this.now()]);
  }

  sweep() {
    for (const key of this.at.keys()) if (!this.live(key).length) this.at.delete(key);
  }
}

export class Limiter {
  private sessions = new Map<string, number>();
  private total = 0;
  private turns = new Map<string, number[]>();
  private audio = new Map<string, Array<{ at: number; seconds: number }>>();

  constructor(private o: LimitOptions, private now: () => number = Date.now) {}

  get activeSessions() {
    return this.total;
  }

  /** Admits a session for `ip`, or says why not. Call the returned release exactly once when it ends. */
  openSession(ip: string): { ok: true; release: () => void } | { ok: false; reason: Rejection } {
    if (this.total >= this.o.maxSessions) return { ok: false, reason: 'max_sessions' };
    const n = this.sessions.get(ip) ?? 0;
    if (n >= this.o.sessionsPerIp) return { ok: false, reason: 'sessions_per_ip' };
    this.sessions.set(ip, n + 1);
    this.total++;
    let released = false;
    return {
      ok: true,
      release: () => {
        if (released) return;
        released = true;
        this.total--;
        const left = (this.sessions.get(ip) ?? 1) - 1;
        if (left > 0) this.sessions.set(ip, left);
        else this.sessions.delete(ip);
      },
    };
  }

  /** whether `ip` has a turn left this hour, without taking it */
  hasTurn(ip: string): boolean {
    const t = this.now();
    return (this.turns.get(ip) ?? []).filter((x) => t - x < HOUR).length < this.o.turnsPerIpPerHour;
  }

  hasAudio(ip: string): boolean {
    const t = this.now();
    return (this.audio.get(ip) ?? []).reduce((n, x) => n + (t - x.at < HOUR ? x.seconds : 0), 0) < this.o.audioSecondsPerIpPerHour;
  }

  /** Counts audio for `ip` in a sliding hour. */
  addAudio(ip: string, seconds: number) {
    const t = this.now();
    this.audio.set(ip, [...(this.audio.get(ip) ?? []).filter((x) => t - x.at < HOUR), { at: t, seconds }]);
  }

  /** Counts a turn for `ip` in a sliding hour; false when the hourly budget is used up. */
  takeTurn(ip: string): boolean {
    const t = this.now();
    const list = (this.turns.get(ip) ?? []).filter((x) => t - x < HOUR);
    if (list.length >= this.o.turnsPerIpPerHour) {
      this.turns.set(ip, list);
      return false;
    }
    list.push(t);
    this.turns.set(ip, list);
    return true;
  }

  /** Drops expired windows so the maps don't grow without bound. */
  sweep() {
    const t = this.now();
    for (const [ip, list] of this.turns) {
      const live = list.filter((x) => t - x < HOUR);
      if (live.length) this.turns.set(ip, live);
      else this.turns.delete(ip);
    }
    for (const [ip, list] of this.audio) if (list.every((x) => t - x.at >= HOUR)) this.audio.delete(ip);
  }
}

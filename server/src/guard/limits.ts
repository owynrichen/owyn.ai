// Admission and rate limits for sessions and turns, in memory (one replica). The clock is injectable for tests.

export type LimitOptions = {
  sessionsPerIp: number;
  maxSessions: number;
  turnsPerIpPerHour: number;
};

export type Rejection = 'sessions_per_ip' | 'max_sessions' | 'turns_per_ip';

const HOUR = 3_600_000;

export class Limiter {
  private sessions = new Map<string, number>();
  private total = 0;
  private turns = new Map<string, number[]>();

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

  /** Drops expired turn windows so the map doesn't grow without bound. */
  sweep() {
    const t = this.now();
    for (const [ip, list] of this.turns) {
      const live = list.filter((x) => t - x < HOUR);
      if (live.length) this.turns.set(ip, live);
      else this.turns.delete(ip);
    }
  }
}

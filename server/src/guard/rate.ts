// Message-rate limits for WebSocket frames: token buckets per connection and per visitor, with audio frames and control
// messages budgeted separately (docs/architecture/security.md#abuse-and-cost-controls). The clock is injectable.

/** `burst` messages at once, refilled at `perSecond` */
export type Rate = { perSecond: number; burst: number };
export type MessageKind = 'audio' | 'control';
export type MessageRates = Record<MessageKind, Rate>;

export class TokenBucket {
  private tokens: number;
  private at: number;

  constructor(private rate: Rate, private now: () => number = Date.now) {
    this.tokens = rate.burst;
    this.at = now();
  }

  private refill() {
    const t = this.now();
    this.tokens = Math.min(this.rate.burst, this.tokens + (Math.max(0, t - this.at) / 1000) * this.rate.perSecond);
    this.at = t;
  }

  /** takes one token; false when there is none */
  take(): boolean {
    this.refill();
    if (this.tokens < 1) return false;
    this.tokens--;
    return true;
  }

  get full() {
    this.refill();
    return this.tokens >= this.rate.burst;
  }
}

export class MessageLimiter {
  private visitors = new Map<string, Record<MessageKind, TokenBucket>>();

  /** `connectionsPerVisitor`: a visitor's shared buckets are this many times one connection's */
  constructor(private rates: MessageRates, private connectionsPerVisitor: number, private now: () => number = Date.now) {}

  private buckets(scale: number) {
    const bucket = (r: Rate) => new TokenBucket({ perSecond: r.perSecond * scale, burst: r.burst * scale }, this.now);
    return { audio: bucket(this.rates.audio), control: bucket(this.rates.control) };
  }

  /** the check for one connection of `visitor`: false = over its own rate or the visitor's */
  connection(visitor: string): (kind: MessageKind) => boolean {
    const own = this.buckets(1);
    return (kind) => {
      let shared = this.visitors.get(visitor);
      if (!shared) this.visitors.set(visitor, (shared = this.buckets(Math.max(1, this.connectionsPerVisitor))));
      return own[kind].take() && shared[kind].take();
    };
  }

  /** forgets visitors whose buckets have refilled */
  sweep() {
    for (const [visitor, b] of this.visitors) if (b.audio.full && b.control.full) this.visitors.delete(visitor);
  }

  get tracked() {
    return this.visitors.size;
  }
}

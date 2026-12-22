// One Euro filter (Casiez et al. 2012): heavy smoothing when a face is still (no jitter), little lag when it moves.

const alpha = (cutoff: number, dt: number) => {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
};

export class OneEuro {
  private x: number | null = null;
  private dx = 0;

  constructor(
    private minCutoff = 1,
    private beta = 0.5,
    private dCutoff = 1,
  ) {}

  /** `dt` seconds since the previous sample. */
  filter(value: number, dt: number): number {
    if (this.x === null || dt <= 0) {
      this.x = value;
      return value;
    }
    const d = (value - this.x) / dt;
    this.dx += (d - this.dx) * alpha(this.dCutoff, dt);
    const a = alpha(this.minCutoff + this.beta * Math.abs(this.dx), dt);
    this.x += (value - this.x) * a;
    return this.x;
  }
}

export class OneEuro3 {
  private f: [OneEuro, OneEuro, OneEuro];
  constructor(minCutoff = 1, beta = 0.5) {
    this.f = [new OneEuro(minCutoff, beta), new OneEuro(minCutoff, beta), new OneEuro(minCutoff, beta)];
  }
  filter(v: { x: number; y: number; z: number }, dt: number) {
    return { x: this.f[0].filter(v.x, dt), y: this.f[1].filter(v.y, dt), z: this.f[2].filter(v.z, dt) };
  }
}

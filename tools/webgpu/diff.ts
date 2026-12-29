type Img = { width: number; height: number; data: Uint8Array };

/** How far `got` is from `base` on the target's pixels: those `base` differs from `without` (the same scene, target hidden). `ref`: compare `got` with this instead. */
export function diff(base: Img, without: Img, got: Img, ref = base) {
  let n = 0, sum = 0, over2 = 0, over8 = 0;
  for (let i = 0; i < base.data.length; i += 4) {
    let on = 0, d = 0;
    for (let c = 0; c < 4; c++) {
      on = Math.max(on, Math.abs(base.data[i + c]! - without.data[i + c]!));
      d = Math.max(d, Math.abs(ref.data[i + c]! - got.data[i + c]!));
    }
    if (on <= 1) continue;
    n++;
    sum += d;
    if (d > 2) over2++;
    if (d > 8) over8++;
  }
  if (!n) throw new Error('the target covers no pixel');
  return { pixels: n, mean: sum / n, over2: (100 * over2) / n, over8: (100 * over8) / n };
}

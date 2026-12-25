// Radiance .hdr (RGBE) reading, integer box downscaling and RLE writing.

export type Hdr = { width: number; height: number; rgb: Float32Array };

export function readHdr(buf: Buffer): Hdr {
  let p = 0;
  const line = () => {
    const end = buf.indexOf(0x0a, p);
    if (end < 0) throw new Error('not a Radiance .hdr');
    const s = buf.toString('latin1', p, end);
    p = end + 1;
    return s;
  };
  while (line() !== '');
  const res = line().match(/-Y (\d+) \+X (\d+)/);
  if (!res) throw new Error('unsupported .hdr orientation');
  const height = +res[1]!;
  const width = +res[2]!;
  const rgb = new Float32Array(width * height * 3);
  const scan = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    if (buf[p] === 2 && buf[p + 1] === 2 && !(buf[p + 2]! & 0x80)) {
      p += 4;
      for (let c = 0; c < 4; c++) {
        for (let x = 0; x < width; ) {
          let n = buf[p++]!;
          if (n > 128) {
            n -= 128;
            const v = buf[p++]!;
            while (n--) scan[x++ * 4 + c] = v;
          } else while (n--) scan[x++ * 4 + c] = buf[p++]!;
        }
      }
    } else {
      scan.set(buf.subarray(p, p + width * 4));
      p += width * 4;
    }
    for (let x = 0; x < width; x++) {
      const e = scan[x * 4 + 3]!;
      const f = e ? Math.pow(2, e - 136) : 0;
      for (let c = 0; c < 3; c++) rgb[(y * width + x) * 3 + c] = scan[x * 4 + c]! * f;
    }
  }
  return { width, height, rgb };
}

/** Box filter to `width`, which must divide the source width. */
export function downscale(src: Hdr, width: number): Hdr {
  const k = src.width / width;
  if (!Number.isInteger(k) || !Number.isInteger(src.height / k)) throw new Error(`cannot downscale ${src.width}x${src.height} to width ${width}`);
  const height = src.height / k;
  const rgb = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) s += src.rgb[((y * k + j) * src.width + x * k + i) * 3 + c]!;
        rgb[(y * width + x) * 3 + c] = s / (k * k);
      }
  return { width, height, rgb };
}

export function writeHdr({ width: w, height: h, rgb }: Hdr): Buffer {
  const out = [Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${h} +X ${w}\n`)];
  for (let y = 0; y < h; y++) {
    const rgbe = new Uint8Array(w * 4);
    for (let x = 0; x < w; x++) {
      const v = [0, 1, 2].map((c) => rgb[(y * w + x) * 3 + c]!);
      const m = Math.max(...v);
      if (m < 1e-32) continue;
      const e = Math.ceil(Math.log2(m) + 1e-9);
      const sc = 256 / Math.pow(2, e);
      for (let c = 0; c < 3; c++) rgbe[x * 4 + c] = Math.min(255, Math.floor(v[c]! * sc));
      rgbe[x * 4 + 3] = e + 128;
    }
    const bytes = [2, 2, w >> 8, w & 255];
    for (let c = 0; c < 4; c++) {
      let x = 0;
      while (x < w) {
        let run = 1;
        while (x + run < w && run < 127 && rgbe[(x + run) * 4 + c] === rgbe[x * 4 + c]) run++;
        if (run > 2) {
          bytes.push(128 + run, rgbe[x * 4 + c]!);
          x += run;
          continue;
        }
        let n = 0;
        const start = x;
        while (x < w && n < 128) {
          if (x + 2 < w && rgbe[x * 4 + c] === rgbe[(x + 1) * 4 + c] && rgbe[x * 4 + c] === rgbe[(x + 2) * 4 + c]) break;
          x++;
          n++;
        }
        bytes.push(n);
        for (let i = start; i < start + n; i++) bytes.push(rgbe[i * 4 + c]!);
      }
    }
    out.push(Buffer.from(bytes));
  }
  return Buffer.concat(out);
}

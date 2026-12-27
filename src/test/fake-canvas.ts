// OffscreenCanvas with real pixels, enough for src/vision: draw (nearest pixel), read, write and "encode". The encoded
// JPEG is a valid shell whose scan data is a checksum of the pixels, with the Exif block some browsers add.
type Source = { width: number; height: number; data: Uint8ClampedArray };

export const jpegOf = (body: number[], exif = true) =>
  new Uint8Array([
    0xff, 0xd8,
    ...(exif ? [0xff, 0xe1, 0, 8, 0x45, 0x78, 0x69, 0x66, 0, 0] : []),
    0xff, 0xdb, 0, 3, 1,
    0xff, 0xc0, 0, 3, 2,
    0xff, 0xda, 0, 3, 3,
    ...body,
    0xff, 0xd9,
  ]);

export class FakeCanvas {
  static made: FakeCanvas[] = [];
  /** extra bytes per encode, by quality */
  static size: (quality: number) => number = () => 0;
  data: Uint8ClampedArray;
  constructor(readonly width: number, readonly height: number) {
    this.data = new Uint8ClampedArray(width * height * 4);
    FakeCanvas.made.push(this);
  }
  getContext() {
    // quarter turns only: [a, b, c, d, e, f] as in setTransform
    let m = [1, 0, 0, 1, 0, 0] as number[];
    return {
      setTransform: (...t: number[]) => void (m = t),
      drawImage: (s: Source, ...a: number[]) => {
        const [sx, sy, sw, sh, dx, dy, dw, dh] = a.length === 8 ? a as [number, number, number, number, number, number, number, number] : [0, 0, s.width, s.height, 0, 0, s.width, s.height] as const;
        for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
          const i = (Math.floor(sy + ((y + 0.5) * sh) / dh) * s.width + Math.floor(sx + ((x + 0.5) * sw) / dw)) * 4;
          const [px, py] = [dx + x + 0.5, dy + y + 0.5];
          this.data.set(s.data.subarray(i, i + 4), (Math.floor(m[1]! * px + m[3]! * py + m[5]!) * this.width + Math.floor(m[0]! * px + m[2]! * py + m[4]!)) * 4);
        }
      },
      getImageData: () => ({ data: this.data.slice(), width: this.width, height: this.height }),
      putImageData: (p: { data: Uint8ClampedArray }) => void this.data.set(p.data),
    };
  }
  async convertToBlob({ quality }: { quality: number }) {
    let sum = 0;
    for (const v of this.data) sum = (sum * 31 + v) % 251;
    return new Blob([jpegOf([sum, ...new Array(FakeCanvas.size(quality)).fill(1)])]);
  }
}

/** A picture of one grey with a bright square "face" at (x, y, side). */
export function picture(width: number, height: number, face?: { x: number; y: number; w: number; h: number }) {
  const data = new Uint8ClampedArray(width * height * 4).fill(100);
  if (face) for (let y = face.y; y < face.y + face.h; y++) for (let x = face.x; x < face.x + face.w; x++) data.set([250, (x * 7) % 256, (y * 5) % 256, 255], (y * width + x) * 4);
  return { width, height, data, close() {} };
}

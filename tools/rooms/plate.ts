// The maths of a room's plate: the visible part of the HDRI in yaw/pitch, blurred like a portrait lens (a disk, in
// linear light, so lamps and windows open into bokeh), then exposed, Khronos PBR Neutral tone mapped (as the page does)
// and sRGB encoded.
import { direction, equirectAt, PLATE, type Room } from '../../src/scenedebug/rooms';
import type { Hdr } from '../hdri/rgbe';

export function crop(src: Hdr, room: Room, width = PLATE.width, height = PLATE.height): Hdr {
  const rgb = new Float32Array(width * height * 3);
  const at = (x: number, y: number, c: number) => src.rgb[(Math.max(0, Math.min(src.height - 1, y)) * src.width + ((x + src.width) % src.width)) * 3 + c]!;
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const yaw = -PLATE.yaw + (2 * PLATE.yaw * (i + 0.5)) / width;
      const pitch = PLATE.up - ((PLATE.up - PLATE.down) * (j + 0.5)) / height;
      const { u, v } = equirectAt(direction(yaw, pitch), room.rotation);
      const x = u * src.width - 0.5, y = v * src.height - 0.5;
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
      for (let c = 0; c < 3; c++)
        rgb[(j * width + i) * 3 + c] = (at(x0, y0, c) * (1 - fx) + at(x0 + 1, y0, c) * fx) * (1 - fy) + (at(x0, y0 + 1, c) * (1 - fx) + at(x0 + 1, y0 + 1, c) * fx) * fy;
    }
  return { width, height, rgb };
}

/** disk blur of `radius` pixels, edges clamped; each row of the disk is a running sum */
export function diskBlur({ width, height, rgb }: Hdr, radius: number): Hdr {
  const r = Math.round(radius);
  if (r < 1) return { width, height, rgb };
  const sum = new Float64Array((width + 1) * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let c = 0; c < 3; c++) sum[(y * (width + 1) + x + 1) * 3 + c] = sum[(y * (width + 1) + x) * 3 + c]! + rgb[(y * width + x) * 3 + c]!;
  const half = Array.from({ length: 2 * r + 1 }, (_, k) => Math.round(Math.sqrt(r * r - (k - r) ** 2)));
  const out = new Float32Array(rgb.length);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let c = 0; c < 3; c++) {
        let s = 0, n = 0;
        half.forEach((w, k) => {
          const row = Math.max(0, Math.min(height - 1, y + k - r)) * (width + 1);
          const a = Math.max(0, x - w), b = Math.min(width, x + w + 1);
          s += sum[(row + b) * 3 + c]! - sum[(row + a) * 3 + c]!;
          n += b - a;
        });
        out[(y * width + x) * 3 + c] = s / n;
      }
  return { width, height, rgb: out };
}

/** Khronos PBR Neutral (three's NeutralToneMapping) */
export function neutral(c: [number, number, number]): [number, number, number] {
  const start = 0.8 - 0.04, desaturation = 0.15;
  const low = Math.min(...c);
  const offset = low < 0.08 ? low - 6.25 * low * low : 0.04;
  let out = c.map((v) => v - offset) as [number, number, number];
  const peak = Math.max(...out);
  if (peak < start) return out;
  const d = 1 - start;
  const newPeak = 1 - (d * d) / (peak + d - start);
  out = out.map((v) => (v * newPeak) / peak) as [number, number, number];
  const g = 1 - 1 / (desaturation * (peak - newPeak) + 1);
  return out.map((v) => v * (1 - g) + newPeak * g) as [number, number, number];
}

const srgb = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

/** RGBA bytes of the tone-mapped plate */
export function encode({ width, height, rgb }: Hdr, exposure: number): Buffer {
  const out = Buffer.alloc(width * height * 4, 255);
  for (let i = 0; i < width * height; i++) {
    const c = neutral([rgb[i * 3]! * exposure, rgb[i * 3 + 1]! * exposure, rgb[i * 3 + 2]! * exposure]);
    for (let k = 0; k < 3; k++) out[i * 4 + k] = Math.round(Math.max(0, Math.min(1, srgb(Math.max(0, c[k]!)))) * 255);
  }
  return out;
}

const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** Paints a retouched part over the encoded plate (tools/rooms/patches/: RGBA, plate-sized, sharp), blurred like it. */
export function retouch(plate: Buffer, patch: Buffer, width: number, height: number, radius: number): Buffer {
  const rgb = new Float32Array(width * height * 3);
  for (let i = 0; i < width * height; i++) for (let c = 0; c < 3; c++) rgb[i * 3 + c] = linear(patch[i * 4 + c]! / 255);
  const soft = diskBlur({ width, height, rgb }, radius);
  const out = Buffer.from(plate);
  for (let i = 0; i < width * height; i++) {
    const a = patch[i * 4 + 3]! / 255;
    if (a) for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(plate[i * 4 + c]! * (1 - a) + srgb(soft.rgb[i * 3 + c]!) * 255 * a);
  }
  return out;
}

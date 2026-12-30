// Tries the covering rules (areasOf in src/vision/find.ts) on finds kept earlier, in seconds instead of hours:
//   KEEP=<folder>/finds.jsonl SPLIT=... npx tsx scripts/check-cover.ts <folder>     # frames with known faces
//   npx tsx scripts/check-people.ts <folder> finds                                  # generated people, no known faces
//   npx tsx scripts/tune-cover.ts <finds.jsonl> [more.jsonl...]
// Prints the missed faces and how much each kind of area hides, in all and alone. Tuning pictures only, never FHIBE
// (docs/architecture/security.md). Keep the files in a private folder and delete them afterwards.
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import type { Box } from '../src/vision/boxes.ts';
import { reach } from '../src/vision/fill.ts';
import { areasOf, type Area, type Finds } from '../src/vision/find.ts';
import { quantile } from '../tools/vision/people.ts';
import { missed, type Case, type Picture, type Truth } from '../tools/vision/score.ts';

type Packed = Omit<Finds, 'mask' | 'light'> & { mask: { w: number; h: number; data: string }; light: { width: number; height: number; grey: string } };
export type Kept = { id?: string; set?: string; refused: boolean; k?: Case; p?: Picture; skin?: Truth['skin']; people?: Array<{ face: Box; points: number[]; behind: Box | null }>; finds?: Packed };

export function unpacked({ mask, light, ...f }: Packed): Finds {
  const grey = Buffer.from(light.grey, 'base64');
  const data = new Uint8ClampedArray(grey.length * 4);
  new Uint32Array(data.buffer).set(Uint32Array.from(grey, (v) => v * 0x01010101));
  return { ...f, mask: { w: mask.w, h: mask.h, data: Float32Array.from(Buffer.from(mask.data, 'base64'), (v) => v / 255) }, light: { data, width: light.width, height: light.height } };
}

/** Share of the picture that is hidden, and of the people in it (their outlines). */
export function hiddenShare(areas: readonly Box[], f: Finds): { all: number; people: number } {
  let [n, on, body, bodyOn] = [0, 0, 0, 0];
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const [px, py] = [((x + 0.5) / 32) * f.w, ((y + 0.5) / 32) * f.h];
      const hit = areas.some((a) => reach(a, px, py) <= 1);
      const person = f.mask.data[Math.floor(((y + 0.5) / 32) * f.mask.h) * f.mask.w + Math.floor(((x + 0.5) / 32) * f.mask.w)]! > 0.5;
      n++;
      on += +hit;
      body += +person;
      bodyOn += +(hit && person);
    }
  }
  return { all: on / n, people: body ? bodyOn / body : 0 };
}

export async function* kept(files: readonly string[]): AsyncGenerator<Kept> {
  for (const file of files) for await (const line of createInterface({ input: createReadStream(file) })) if (line) yield JSON.parse(line) as Kept;
}

type Group = { frames: number; missed: number; all: number[]; people: number[]; alone: number[][] };
if (import.meta.main) {
  const KINDS: Array<Area['by']> = ['face', 'faint', 'shade', 'person'];
  const groups = new Map<string, Group>();
  for await (const r of kept(process.argv.slice(2))) {
    if (r.refused || !r.finds) continue;
    const f = unpacked(r.finds);
    const areas = areasOf(f);
    const light = r.k?.effect === 'none' ? (r.k.turn ? 'turned' : 'ordinary light') : r.k?.light ? 'bad light' : r.k?.effect;
    const name = r.k ? `${light}, ${r.k.backdrop ?? (r.k.size ? 'room' : 'as taken')}` : r.set!;
    const g = groups.get(name) ?? { frames: 0, missed: 0, all: [], people: [], alone: KINDS.map(() => []) };
    groups.set(name, g);
    g.frames++;
    if (r.people?.some((q) => missed(q.face, q.points, areas, q.behind, r.skin))) {
      g.missed++;
      if (process.env.MISSES) console.log(`missed: ${r.p?.file} ${JSON.stringify(r.k)}`);
    }
    const share = hiddenShare(areas, f);
    g.all.push(share.all);
    g.people.push(share.people);
    KINDS.forEach((k, i) => g.alone[i]!.push(hiddenShare(areas.filter((a) => a.by === k), f).all));
  }
  const pct = (xs: number[], q = 0.5) => `${(100 * quantile(xs, q)).toFixed(0)}%`;
  for (const [name, g] of [...groups].sort()) console.log(`${name.padEnd(28)} missed ${g.missed} of ${g.frames}; hidden p50 ${pct(g.all)}, p90 ${pct(g.all, 0.9)}, of the people ${pct(g.people)}; alone: ${KINDS.map((k, i) => `${k} ${pct(g.alone[i]!)}`).join(', ')}`);
}

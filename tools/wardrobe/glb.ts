// The GLB writer of the wardrobe build: one node per part; garments carry the body's skeleton (bones by name), head items
// (hats, glasses) don't. Positions are metres in the head's rest space, as fitted (tools/wardrobe/fit.ts).
import { fileBone } from '../../src/rig.ts';
import { writeFileSync } from 'node:fs';
import type { Mesh } from './geo.ts';
import { normals } from './geo.ts';
import { BONES, PARENTS, type V } from './fit.ts';

export type Part = { name: string; mesh: Mesh; colour: V; rough: number; metal?: number; W?: number[][]; /** 0 to 1 at each point: how free it is to swing (src/collar.ts) */ flap?: number[] };
export type Info = { eyeMid: V; unit: number; extras: Record<string, unknown>; boneAt?: Record<string, V>; bones?: string[]; parents?: (string | null)[] };

const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
/** #rrggbb as linear factors */
export const hex = (s: string): V => [1, 3, 5].map((i) => linear(parseInt(s.slice(i, i + 2), 16) / 255)) as V;

export function writeGlb(path: string, parts: Part[], info: Info) {
  const chunks: Buffer[] = [], views: object[] = [], accessors: object[] = [];
  let size = 0;
  const put = (a: Float32Array | Uint32Array | Uint8Array, type: string, count: number, target?: number, box?: { min: number[]; max: number[] }) => {
    const pad = (4 - (size % 4)) % 4;
    chunks.push(Buffer.alloc(pad), Buffer.from(a.buffer, a.byteOffset, a.byteLength));
    views.push({ buffer: 0, byteOffset: size + pad, byteLength: a.byteLength, ...(target ? { target } : {}) });
    size += pad + a.byteLength;
    const componentType = a instanceof Float32Array ? 5126 : a instanceof Uint32Array ? 5125 : 5121;
    accessors.push({ bufferView: views.length - 1, componentType, count, type, ...box });
    return accessors.length - 1;
  };
  const at = (p: V): V => [0, 1, 2].map((k) => info.eyeMid[k]! + p[k]! * info.unit) as V;
  const skinned = parts.some((p) => p.W);
  const nodes: object[] = [], skins: object[] = [], meshes: object[] = [], materials: object[] = [];
  const roots: number[] = [];
  if (skinned) {
    const bones = info.bones ?? BONES, parent = info.parents ?? PARENTS;
    const world = bones.map((n) => at(info.boneAt![n.replace('.', '')]!));
    bones.forEach((name, i) => {
      const up = parent[i] ? bones.indexOf(parent[i]!) : -1;
      const kids = parent.flatMap((p, k) => (p === name ? [k] : []));
      nodes.push({ name: fileBone(name), translation: world[i]!.map((v, k) => v - (up < 0 ? 0 : world[up]![k]!)), ...(kids.length ? { children: kids } : {}) });
    });
    const ibm = new Float32Array(16 * bones.length);
    world.forEach((w, i) => ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -w[0], -w[1], -w[2], 1], 16 * i));
    skins.push({ joints: bones.map((_, i) => i), skeleton: 0, inverseBindMatrices: put(ibm, 'MAT4', bones.length) });
    roots.push(0);
  }
  for (const part of parts) {
    const P = part.mesh.P.map(at), n = P.length;
    const pos = new Float32Array(P.flat());
    const min = [0, 1, 2].map((k) => Math.fround(Math.min(...P.map((p) => p[k]!)))), max = [0, 1, 2].map((k) => Math.fround(Math.max(...P.map((p) => p[k]!))));
    const attributes: Record<string, number> = {
      POSITION: put(pos, 'VEC3', n, 34962, { min, max }),
      NORMAL: put(new Float32Array(normals(part.mesh).flat()), 'VEC3', n, 34962),
    };
    if (part.W) {
      const joints = new Uint8Array(4 * n), weights = new Float32Array(4 * n);
      part.W.forEach((w, i) => {
        const top = w.map((v, b) => [b, v] as const).sort((a, b) => b[1] - a[1]).slice(0, 4).filter(([, v]) => v > 1e-4);
        const sum = top.reduce((a, [, v]) => a + v, 0);
        top.forEach(([b, v], k) => ((joints[4 * i + k] = b), (weights[4 * i + k] = v / sum)));
      });
      attributes.JOINTS_0 = put(joints, 'VEC4', n, 34962);
      attributes.WEIGHTS_0 = put(weights, 'VEC4', n, 34962);
    }
    if (part.flap) attributes._FLAP = put(new Float32Array(part.flap), 'SCALAR', n, 34962);
    materials.push({ name: part.name, pbrMetallicRoughness: { baseColorFactor: [...part.colour, 1], metallicFactor: part.metal ?? 0, roughnessFactor: part.rough } });
    const indices = put(new Uint32Array(part.mesh.F.flat()), 'SCALAR', part.mesh.F.length * 3, 34963);
    meshes.push({ name: part.name, primitives: [{ attributes, indices, material: materials.length - 1 }] });
    roots.push(nodes.push({ name: part.name, mesh: meshes.length - 1, ...(part.W ? { skin: 0 } : {}) }) - 1);
  }
  const json = { asset: { version: '2.0', generator: 'tools/wardrobe/build.ts' }, scene: 0, scenes: [{ nodes: roots, extras: info.extras }], nodes, meshes, materials, ...(skins.length ? { skins } : {}), accessors, bufferViews: views, buffers: [{ byteLength: size }] };
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]);
  chunks.push(Buffer.alloc((4 - (size % 4)) % 4));
  const bin = Buffer.concat(chunks);
  const head = Buffer.alloc(20), mid = Buffer.alloc(8);
  head.write('glTF', 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(28 + text.length + bin.length, 8);
  head.writeUInt32LE(text.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  mid.writeUInt32LE(bin.length, 0);
  mid.writeUInt32LE(0x004e4942, 4);
  writeFileSync(path, Buffer.concat([head, text, mid, bin]));
}

// Mouth shape-key audit of a head GLB (no rendering, no photos): for every viseme_* and mouth ARKit key, how far the
// lips move and in what way, measured on the lip-region vertices (those viseme_aa moves > 1 mm):
//   max      largest vertex displacement on the head (mm)
//   width    change in mouth-corner span (mm; - = narrower/rounded, + = wider/spread)
//   protr    mean forward motion of the lip region (mm; + = protrusion, needed for O/U/W/CH/SH)
//   upper    mean vertical motion of upper-lip vertices (mm), lower: same for the lower lip
//   asym     |left - right| / (left + right) of displacement (0 = perfectly symmetric)
//   teeth    lower-teeth max displacement (mm), tongue: tongue max displacement (mm)
// Usage: npx tsx tools/lipsync/shapes.ts [public/models/head.glb]
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const file = process.argv[2] ?? 'public/models/head.glb';

// geometry only: drop the textures (webp can't decode in Node) and re-pack the GLB
async function load(path: string) {
  const buf = readFileSync(path);
  const jl = buf.readUInt32LE(12);
  const j = JSON.parse(buf.subarray(20, 20 + jl).toString('utf8'));
  delete j.textures; delete j.images; delete j.samplers;
  j.materials = (j.materials ?? []).map((m: { name?: string }) => ({ name: m.name }));
  for (const k of ['extensionsUsed', 'extensionsRequired']) if (j[k]) j[k] = j[k].filter((e: string) => e !== 'EXT_texture_webp');
  let js = Buffer.from(JSON.stringify(j));
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 32)]);
  const rest = buf.subarray(20 + jl);
  const h = Buffer.alloc(20);
  h.write('glTF', 0); h.writeUInt32LE(2, 4); h.writeUInt32LE(20 + js.length + rest.length, 8); h.writeUInt32LE(js.length, 12); h.writeUInt32LE(0x4e4f534a, 16);
  const glb = Buffer.concat([h, js, rest]);
  await MeshoptDecoder.ready;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const g = await loader.parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.length), '');
  g.scene.updateMatrixWorld(true);
  const meshes = new Map<string, THREE.Mesh>();
  g.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.set(o.name, o as THREE.Mesh); });
  return meshes;
}

const meshes = await load(file);
// world-space positions / displacements (metres)
function arr(m: THREE.Mesh, attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, vector: boolean): Float32Array {
  const out = new Float32Array(attr.count * 3);
  const lin = new THREE.Matrix3().setFromMatrix4(m.matrixWorld);
  const v = new THREE.Vector3();
  for (let i = 0; i < attr.count; i++) {
    v.fromBufferAttribute(attr, i);
    if (vector) v.applyMatrix3(lin); else v.applyMatrix4(m.matrixWorld);
    out.set([v.x, v.y, v.z], i * 3);
  }
  return out;
}
const headMesh = meshes.get('head')!;
const names = Object.keys(headMesh.morphTargetDictionary!);
const base = arr(headMesh, headMesh.geometry.attributes.position!, false);
const target = (m: THREE.Mesh | undefined, k: string) => {
  const i = m?.morphTargetDictionary?.[k];
  const a = i === undefined ? undefined : m!.geometry.morphAttributes.position?.[i];
  return a ? arr(m!, a, true) : null;
};
const mesh = (n: string) => meshes.get(n);
const head = headMesh;
const mag = (d: Float32Array, i: number) => Math.hypot(d[i * 3]!, d[i * 3 + 1]!, d[i * 3 + 2]!);
const maxOf = (d: Float32Array | null) => {
  if (!d) return NaN;
  let m = 0;
  for (let i = 0; i < d.length / 3; i++) m = Math.max(m, mag(d, i));
  return m;
};

// the lip region: what viseme_aa moves, and the mouth centre height (mean y of that region)
const aa = target(head, 'viseme_aa') ?? target(head, 'jawOpen')!;
const region: number[] = [];
for (let i = 0; i < base.length / 3; i++) if (mag(aa, i) > 0.001) region.push(i);
// lips proper: the front-most part of the region, close to the midline height
const zs = region.map((i) => base[i * 3 + 2]!).sort((a, b) => b - a);
const zFront = zs[Math.floor(zs.length * 0.25)]!;
const lips = region.filter((i) => base[i * 3 + 2]! >= zFront);
const midY = lips.reduce((s, i) => s + base[i * 3 + 1]!, 0) / lips.length;
const xs = lips.map((i) => base[i * 3]!);
const xMin = Math.min(...xs);
const xMax = Math.max(...xs);
const corners = lips.filter((i) => base[i * 3]! < xMin + 0.004 || base[i * 3]! > xMax - 0.004);

const keys = names.filter((k) => k.startsWith('viseme_') || k.startsWith('mouth') || k.startsWith('jaw') || k === 'tongueOut' || k === 'cheekPuff');
const mm = (v: number) => (Number.isFinite(v) ? (v * 1000).toFixed(1) : '-');
const rows = keys.map((k) => {
  const d = target(head, k)!;
  let protr = 0, up = 0, nu = 0, lo = 0, nl = 0, L = 0, R = 0;
  for (const i of lips) {
    protr += d[i * 3 + 2]!;
    if (base[i * 3 + 1]! > midY) { up += d[i * 3 + 1]!; nu++; } else { lo += d[i * 3 + 1]!; nl++; }
    if (base[i * 3]! > 0) L += mag(d, i); else R += mag(d, i);
  }
  const span = (s: number) => {
    const c = corners.map((i) => base[i * 3]! + s * d[i * 3]!);
    return Math.max(...c) - Math.min(...c);
  };
  return {
    key: k, max: mm(maxOf(d)), width: mm(span(1) - span(0)), protr: mm(protr / lips.length),
    upper: mm(up / Math.max(1, nu)), lower: mm(lo / Math.max(1, nl)),
    asym: (L + R > 1e-6 ? Math.abs(L - R) / (L + R) : 0).toFixed(2),
    teeth: mm(maxOf(target(mesh('teeth-lower'), k))), tongue: mm(maxOf(target(mesh('tongue'), k))),
  };
});
console.log(`${file}: ${lips.length} lip vertices, ${corners.length} corner vertices`);
console.table(rows);

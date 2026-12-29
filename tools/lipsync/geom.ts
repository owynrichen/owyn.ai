// Head GLB geometry for the lip-sync tools (no rendering, no textures): meshes with world-space positions and morph
// displacements. `pulls`: a face-pulls file to apply first (src/facepulls.ts).
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { HeadPulls, parsePulls } from '../../src/facepulls.ts';

// geometry only: drop the textures (webp can't decode in Node) and re-pack the GLB
export function bareGlb(path: string): ArrayBuffer {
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
  return glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.length);
}

export async function loadMeshes(path: string, pulls?: string): Promise<Map<string, THREE.Mesh>> {
  const data = bareGlb(path);
  await MeshoptDecoder.ready;
  const g = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(data, '');
  g.scene.updateMatrixWorld(true);
  if (pulls) HeadPulls.of(g.scene)!.set(readPulls(pulls));
  const meshes = new Map<string, THREE.Mesh>();
  g.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.set(o.name, o as THREE.Mesh); });
  return meshes;
}

export const readPulls = (file: string) => parsePulls(JSON.parse(readFileSync(file, 'utf8')).pulls);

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

/** world-space vertex positions (metres) */
export const worldPos = (m: THREE.Mesh) => arr(m, m.geometry.attributes.position!, false);

/** world-space displacement of one morph target, or null if the mesh lacks it */
export function worldDelta(m: THREE.Mesh | undefined, key: string): Float32Array | null {
  const i = m?.morphTargetDictionary?.[key];
  const a = i === undefined ? undefined : m!.geometry.morphAttributes.position?.[i];
  return a ? arr(m!, a, true) : null;
}

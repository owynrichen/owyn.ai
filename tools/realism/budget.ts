// What every shippable head must have, read from the GLB's own header: size, triangles and shape keys (owyn-likeness §4, §5).
import { readFileSync } from 'node:fs';

/** Triangles include the scalp's hair cards: a9 has 66k and b10 71k, so this allows about a tenth more. */
export const LIMITS = { bytes: 6_000_000, triangles: 80_000 };
const KEYS = `browDownLeft browDownRight browInnerUp browOuterUpLeft browOuterUpRight cheekPuff cheekSquintLeft cheekSquintRight
eyeBlinkLeft eyeBlinkRight eyeLookDownLeft eyeLookDownRight eyeLookInLeft eyeLookInRight eyeLookOutLeft eyeLookOutRight eyeLookUpLeft
eyeLookUpRight eyeSquintLeft eyeSquintRight eyeWideLeft eyeWideRight jawForward jawLeft jawOpen jawRight mouthClose mouthDimpleLeft
mouthDimpleRight mouthFrownLeft mouthFrownRight mouthFunnel mouthLeft mouthLowerDownLeft mouthLowerDownRight mouthPressLeft
mouthPressRight mouthPucker mouthRight mouthRollLower mouthRollUpper mouthShrugLower mouthShrugUpper mouthSmileLeft mouthSmileRight
mouthStretchLeft mouthStretchRight mouthUpperUpLeft mouthUpperUpRight noseSneerLeft noseSneerRight tongueOut viseme_sil viseme_PP
viseme_FF viseme_TH viseme_DD viseme_kk viseme_CH viseme_SS viseme_nn viseme_RR viseme_aa viseme_E viseme_I viseme_O viseme_U`.split(/\s+/);

type Gltf = {
  meshes: Array<{ name?: string; extras?: { targetNames?: string[] }; primitives: Array<{ indices?: number }> }>;
  accessors: Array<{ count: number }>;
};

export function readGltf(glb: Buffer): Gltf {
  if (glb.toString('latin1', 0, 4) !== 'glTF') throw new Error('not a GLB');
  return JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12))) as Gltf;
}

export function headBudget(file: string) {
  const glb = readFileSync(file), g = readGltf(glb);
  const triangles = g.meshes.reduce((n, m) => n + m.primitives.reduce((k, p) => k + (p.indices === undefined ? 0 : g.accessors[p.indices]!.count / 3), 0), 0);
  const keys = g.meshes.find((m) => m.name === 'head')?.extras?.targetNames ?? [];
  const missing = KEYS.filter((k) => !keys.includes(k));
  const problems = [
    ...(glb.length > LIMITS.bytes ? [`${(glb.length / 1e6).toFixed(1)} MB is over ${LIMITS.bytes / 1e6} MB`] : []),
    ...(triangles > LIMITS.triangles ? [`${triangles} triangles are over ${LIMITS.triangles}`] : []),
    ...(missing.length ? [`shape keys missing on head: ${missing.join(', ')}`] : []),
  ];
  return { bytes: glb.length, triangles, keys: keys.length, problems };
}

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { coverageAlpha, setupHair } from './hair';

/** Morph target bindings of a loaded head: name -> list of [mesh, index]. */
export type MorphMap = Map<string, Array<[THREE.Mesh, number]>>;

/**
 * Parses a head GLB the way the client shows it (meshopt, webp, morph targets). Shared by the avatar and the
 * likeness test renderer (tools/likeness/) so tests see what visitors see.
 */
export async function parseHeadGlb(data: ArrayBuffer, resourcePath = '/models/') {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(data, resourcePath);
  const morphs: MorphMap = new Map();
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    // alpha-tested hair cards (glTF alphaMode MASK): with the renderer's MSAA, alpha-to-coverage gives soft strand
    // edges without sorted blending (no order artefacts between overlapping cards); alpha is added, not replaced,
    // so hair over skin isn't see-through to the page (src/hair.ts coverageAlpha)
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (m && m.alphaTest > 0) coverageAlpha(m);
    }
    if (!mesh.morphTargetDictionary) return;
    for (const [name, idx] of Object.entries(mesh.morphTargetDictionary)) {
      if (!morphs.has(name)) morphs.set(name, []);
      morphs.get(name)!.push([mesh, idx]);
    }
  });
  // strand-card hair (head-owyn-a4+): Kajiya-Kay shading and spring-driven sway (src/hair.ts)
  const hair = setupHair(gltf.scene);
  return { scene: gltf.scene, morphs, hair };
}

/** Default head model URL. */
export const DEFAULT_HEAD_URL = '/models/head.glb';

/**
 * Dev-only `?head=<name>` override to try a candidate head (e.g. `?head=head-owyn-a3` loads
 * /models/head-owyn-a3.glb). Only plain names under /models/ ending in .glb are allowed; anything else, or a
 * production build, gets the default head.
 */
export function headUrl(param: string | null, dev: boolean): string {
  if (!dev || !param) return DEFAULT_HEAD_URL;
  const name = param.replace(/\.glb$/, '');
  return /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(name) && !name.includes('..') ? `/models/${name}.glb` : DEFAULT_HEAD_URL;
}

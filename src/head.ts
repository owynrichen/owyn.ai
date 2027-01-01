import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { addFaceNormals } from './facerig';
import { coverageAlpha, setupHair, prepareHair } from './hair';
import { DEFAULT_MODEL, modelName, type ModelInfo } from '../shared/models';

/** Morph target bindings of a loaded head: name -> list of [mesh, index]. */
export type MorphMap = Map<string, Array<[THREE.Mesh, number]>>;

/**
 * Parses a head GLB the way the client shows it (meshopt, webp, morph targets). Shared by the avatar and the
 * likeness test renderer (tools/likeness/) so tests see what visitors see. `edit` may change the shape keys first.
 */
export async function parseHeadGlb(data: ArrayBuffer, resourcePath = '/models/', edit?: (scene: THREE.Group) => void) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(data, resourcePath);
  const morphs: MorphMap = new Map();
  edit?.(gltf.scene);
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
    if (mesh.name === 'head') addFaceNormals(mesh);
    for (const [name, idx] of Object.entries(mesh.morphTargetDictionary)) {
      if (!morphs.has(name)) morphs.set(name, []);
      morphs.get(name)!.push([mesh, idx]);
    }
  });
  // strand-card hair (head-owyn-a4+): Kajiya-Kay shading and spring-driven sway (src/hair.ts)
  await prepareHair(gltf.scene);
  const hair = setupHair(gltf.scene);
  return { scene: gltf.scene, morphs, hair };
}

/** Default head model URL. */
export const DEFAULT_HEAD_URL = `/models/${DEFAULT_MODEL}.glb`;

/**
 * The URL for the `?head=<name>` setting (e.g. `head-owyn-a9` loads /models/head-owyn-a9.glb). Only plain names
 * (shared/models.ts) that are in `available` (GET /api/models) are allowed; `available` null (the list couldn't be
 * fetched) allows any plain name in dev builds and only the default head otherwise.
 */
export function headUrl(param: string | null, available: readonly string[] | null, dev = false): string {
  const name = modelName(param);
  if (!name) return DEFAULT_HEAD_URL;
  const ok = available ? available.includes(name) : dev;
  return ok ? `/models/${name}.glb` : DEFAULT_HEAD_URL;
}

/** The head models the server can serve (GET /api/models), or null if the call fails. */
export async function fetchModels(): Promise<ModelInfo[] | null> {
  try {
    const res = await fetch('/api/models');
    if (!res.ok) return null;
    const body = (await res.json()) as { models?: ModelInfo[] };
    return Array.isArray(body.models) ? body.models.filter((m) => modelName(m?.name) === m.name) : null;
  } catch {
    return null;
  }
}

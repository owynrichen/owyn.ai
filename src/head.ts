import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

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
    if (!mesh.isMesh || !mesh.morphTargetDictionary) return;
    for (const [name, idx] of Object.entries(mesh.morphTargetDictionary)) {
      if (!morphs.has(name)) morphs.set(name, []);
      morphs.get(name)!.push([mesh, idx]);
    }
  });
  return { scene: gltf.scene, morphs };
}

// Node materials for WebGPURenderer (owyn-9ah.49). WebGPURenderer ignores onBeforeCompile, so each patch has a TSL twin.
// `nodeMaterial()` takes a material as the WebGL path built it and reads the tags the patch left in its userData, so the
// two paths share how materials are chosen and what feeds their uniforms. Ported: AO bake, eyes, teeth/gums/tongue,
// garment weave, skin, hair cards, wig cap, beard shells, beard, brow and lash strands, undercoat, long hair and wigs.
// paint and grime overlays, floor shadows, the pull editor's heat map, the rooms, fire and show, the style passes. The camera
// environment's passes are in ./camenv, handed to CameraEnvLight as its host's `gpu`.
import type * as THREE from 'three';
import { attribute, float, mix, sRGBTransferEOTF } from 'three/tsl';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import { beardNodes } from './beard';
import { eyeShading } from './eyes';
import { fabricNodes } from './fabric';
import { beamTwin, flameTwin, glowTwin, sprites } from './fire';
import { blobTwin, heatTwin } from './flat';
import { hairShading, wigCapNodes } from './hair';
import { grimeNodes } from './layers';
import { longHairShading } from './longhair';
import { OwynLighting, type N, type Shading } from './lighting';
import { oralShading } from './oral';
import { blurTwin, roomTwin } from './room';
import { skinShading } from './skin';
import { strandShading, undercoatNodes } from './strands';
import { styleTwin } from './styles';

/**
 * Gives everything under `root` its node material, and a quad per point to the points that have a size. `screen`: it is
 * drawn straight to the canvas, not into a picture first. The fire's and show's GLSL writes there as is, while
 * WebGPURenderer encodes what it is given, so their colours are decoded first.
 */
export function nodeObjects(root: THREE.Object3D, screen = false) {
  const raw = (c: N) => (screen ? (sRGBTransferEOTF(c) as N) : c);
  const points: THREE.Points[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if ((o as THREE.Points).isPoints && (mesh.material as THREE.Material).userData.points) points.push(o as THREE.Points);
    else if (mesh.isMesh) mesh.material = Array.isArray(mesh.material) ? mesh.material.map((m) => nodeMaterial(m, raw)) : nodeMaterial(mesh.material, raw);
  });
  for (const p of points) {
    const out = sprites(p, raw);
    p.parent!.add(out);
    p.removeFromParent();
  }
}

/** The node twin of a standard or physical material, or the material itself when it has no patch to port. */
export function nodeMaterial(m: THREE.Material, raw: (c: N) => N = (c) => c): THREE.Material {
  const { aoDirect, eye, oral, oralParts, fabric, skin, skinUniforms, hair, beardShells, wigCap, strands, undercoat, longHair, grime } = m.userData;
  // unlit, with nothing of the material they stand in for to keep
  if (m.userData.blob !== undefined) return blobTwin(m as THREE.ShaderMaterial);
  if (m.userData.pullHeat !== undefined) return heatTwin(m as THREE.MeshBasicMaterial);
  if (m.userData.fire) {
    const twin = { flame: flameTwin, glow: glowTwin, beam: beamTwin }[m.userData.fire as 'flame' | 'glow' | 'beam'];
    return twin(m as THREE.ShaderMaterial, raw);
  }
  if (m.userData.stylePass) return styleTwin(m as THREE.ShaderMaterial);
  if (m.userData.roomBlur) return blurTwin(m as THREE.ShaderMaterial);
  if (m.userData.roomPatch) return roomTwin(m as THREE.MeshBasicMaterial, m.userData.roomPatch);
  const physical = !!(m as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial;
  if (aoDirect === undefined && !eye && !oral && !fabric && !skin && !hair && !beardShells && !wigCap && !strands && !undercoat && !longHair && !grime) return m; // the renderer converts it as it is
  const out = physical ? new MeshPhysicalNodeMaterial() : new MeshStandardNodeMaterial();
  // as three's own conversion does; userData is shared, not copied (its uniforms must stay the same objects)
  const { uuid } = out;
  for (const key in m) if (key !== '_listeners') (out as N)[key] = (m as N)[key];
  Object.assign(out, { uuid });
  out.userData = { ...m.userData };
  // WebGPURenderer re-reads a still mesh's uniforms only for a material with a node in one of its properties; the
  // hooks below are functions, which it can't see (the eyes, the wind and followLips would freeze)
  (out as N).refreshNode = float(0);

  const shading: Shading = oral
    ? oralShading(out as MeshPhysicalNodeMaterial, oral, oralParts)
    : skin ? skinShading(out as MeshPhysicalNodeMaterial, skinUniforms, skin)
      : hair ? hairShading(out, hair) : strands ? strandShading(out, strands)
        : longHair ? longHairShading(out, longHair) : { after: [] };
  if (undercoat) undercoatNodes(out, undercoat);
  if (beardShells) beardNodes(out, beardShells);
  if (wigCap) wigCapNodes(out, wigCap);
  if (fabric) fabricNodes(out, fabric.kind, fabric.scale);
  if (grime) grimeNodes(out, grime.amount, grime.scale);
  if (aoDirect !== undefined) {
    const ao = attribute('aoBake', 'float') as N;
    shading.after.push((l) => {
      l.indirectDiffuse.mulAssign(ao);
      l.indirectSpecular.mulAssign(ao.mul(ao));
      l.directDiffuse.mulAssign(mix(float(1), ao, aoDirect));
      l.directSpecular.mulAssign(ao);
    });
  }
  if (eye) shading.after.push(eyeShading(eye));
  if (shading.direct || shading.after.length || hair || beardShells || wigCap || undercoat || grime) {
    const clearcoat = physical && (m as THREE.MeshPhysicalMaterial).clearcoat > 0, sheen = physical && (m as THREE.MeshPhysicalMaterial).sheen > 0;
    if (shading.direct || shading.after.length) out.setupLightingModel = () => new OwynLighting(shading, clearcoat, sheen);
    out.customProgramCacheKey = () => `owyn-tsl-${out.uuid}`; // the hooks are closures the node graph's hash can't see
  }
  return out;
}

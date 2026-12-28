// Node materials for WebGPURenderer (owyn-9ah.49). WebGPURenderer ignores onBeforeCompile, so each patch has a TSL twin.
// `nodeMaterial()` takes a material as the WebGL path built it and reads the tags the patch left in its userData, so the
// two paths share how materials are chosen and what feeds their uniforms. Ported: AO bake, eyes, teeth/gums/tongue,
// garment weave, skin. Not yet (their patches are lost under WebGPURenderer): hair, strands, beard, brows, overlays.
import type * as THREE from 'three';
import { attribute, float, mix } from 'three/tsl';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import { eyeShading } from './eyes';
import { fabricNodes } from './fabric';
import { OwynLighting, type N, type Shading } from './lighting';
import { oralShading } from './oral';
import { skinShading } from './skin';

/** The node twin of a standard or physical material, or the material itself when it has no patch to port. */
export function nodeMaterial(m: THREE.Material): THREE.Material {
  const { aoDirect, eye, oral, oralParts, fabric, skin, skinUniforms } = m.userData;
  const physical = !!(m as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial;
  if (aoDirect === undefined && !eye && !oral && !fabric && !skin) return m; // the renderer converts it as it is
  const out = physical ? new MeshPhysicalNodeMaterial() : new MeshStandardNodeMaterial();
  // as three's own conversion does; userData is shared, not copied (its uniforms must stay the same objects)
  for (const key in m) (out as N)[key] = (m as N)[key];
  out.userData = { ...m.userData };

  const shading: Shading = oral
    ? oralShading(out as MeshPhysicalNodeMaterial, oral, oralParts)
    : skin ? skinShading(out as MeshPhysicalNodeMaterial, skinUniforms, skin) : { after: [] };
  if (fabric) fabricNodes(out, fabric.kind, fabric.scale);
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
  if (shading.direct || shading.after.length) {
    const clearcoat = physical && (m as THREE.MeshPhysicalMaterial).clearcoat > 0, sheen = physical && (m as THREE.MeshPhysicalMaterial).sheen > 0;
    out.setupLightingModel = () => new OwynLighting(shading, clearcoat, sheen);
    out.customProgramCacheKey = () => `owyn-tsl-${out.uuid}`; // the hooks are closures the node graph's hash can't see
  }
  return out;
}

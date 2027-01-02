// Puts the wardrobe on him (docs/art/wardrobe.md): loads the pieces (public/models/wardrobe/, built by
// tools/wardrobe/build.ts), hangs garments on the body's skeleton and hats and glasses on the head's bone, moved and
// scaled to the head shown, and gives the cloth its weave.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { asset } from './assets';
import type { BodyParts } from './body';
import type { Clip } from './hairclip';
import { grimy } from './layers';
import { bone as rigBone } from './rig';
import { setLod } from './lod';
import type { Tier } from './skin';
import { OUTFITS, type Wear } from './wardrobe';

export type Piece = { name: string; scene: THREE.Object3D; garment: boolean; /** skinned to the legs' bones (src/legs.ts) */ lower?: boolean };
export type Extras = { eyeMid: number[]; unit: number; ringMean?: number[]; clip?: Clip; floor?: number };

export const pieceUrl = (name: string) => `/models/wardrobe/${name}.glb`;
const files = new Map<string, Promise<ArrayBuffer>>();
const fetchPiece = (name: string) => {
  let p = files.get(name);
  if (!p) {
    p = fetch(asset(pieceUrl(name))).then((r) => {
      if (!r.ok || (r.headers.get('content-type') ?? '').includes('text/html')) throw new Error(`no GLB at ${pieceUrl(name)}`);
      return r.arrayBuffer();
    });
    p.catch(() => files.delete(name));
    files.set(name, p);
  }
  return p;
};

const namesOf = (wear: Wear, body: boolean, legs: boolean) => {
  const lower = body && legs ? OUTFITS[wear.outfit]!.lower : [];
  const garments = body ? [...OUTFITS[wear.outfit]!.parts, ...lower] : [];
  return { lower, garments, names: [...garments, ...[wear.hat, wear.glasses].filter((n) => n !== 'none')] };
};

/** The files of `wear`, before the change that needs them. */
export const fetchWear = async (wear: Wear, body: boolean, legs = false) => void (await Promise.allSettled(namesOf(wear, body, legs).names.map(fetchPiece)));

/** Fresh copies of everything `wear` needs; garments only with a body to hang them on. A piece that fails to load is left out. */
export async function loadPieces(wear: Wear, body: boolean, legs = false): Promise<Piece[]> {
  const { lower, garments, names } = namesOf(wear, body, legs);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const loaded = await Promise.all(
    names.map(async (name, i) => {
      try {
        const data = await fetchPiece(name);
        return { name, scene: (await loader.parseAsync(data.slice(0), '')).scene, garment: i < garments.length, lower: lower.includes(name) };
      } catch (err) {
        console.info(`wardrobe: ${name}:`, (err as Error)?.message ?? err);
        return null;
      }
    }),
  );
  return loaded.filter((p) => p !== null);
}

export const extrasOf = (p: Piece) => p.scene.userData as Extras;

/** the fabric of a material named `<fabric>:<what>` */
export const FABRIC: Record<string, { map?: string; tile: number; bump: number }> = {
  wool: { map: 'wool', tile: 0.09, bump: 0.8 },
  linen: { map: 'linen', tile: 0.08, bump: 0.6 },
  velvet: { map: 'velvet', tile: 0.12, bump: 0.5 },
  leather: { map: 'leather', tile: 0.16, bump: 0.8 },
  knit: { map: 'knit', tile: 0.06, bump: 1.4 },
  denim: { map: 'denim', tile: 0.05, bump: 1 },
  fur: { map: 'fur', tile: 0.07, bump: 1.6 },
  canvas: { map: 'canvas', tile: 0.1, bump: 1 },
  flannel: { map: 'wool', tile: 0.07, bump: 0.5 },
  hopsack: { map: 'wool', tile: 0.05, bump: 1.1 },
  silk: { map: 'linen', tile: 0.03, bump: 0.3 },
};
const maps = new Map<string, THREE.Texture>();
const weaving: Array<Promise<unknown>> = [];
/** once the weaves asked for so far have loaded (or failed), so new cloth isn't shown without them */
export const weavesReady = () => Promise.all(weaving);
export const weave = (name: string) => {
  let t = maps.get(name);
  if (!t) {
    let done = () => {};
    weaving.push(new Promise<void>((resolve) => (done = resolve)));
    t = new THREE.TextureLoader().load(asset(`/textures/fabric/${name}.webp`), () => done(), undefined, () => done());
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    maps.set(name, t);
  }
  return t;
};

/**
 * The cloth's weave, from a normal map tiled along the three axes of the rest position (no UVs, and it moves with the
 * garment); flannel also gets its checks. `scale`: metres per unit of the geometry.
 */
export function fabric(m: THREE.MeshStandardMaterial, scale: number) {
  const kind = m.name.split(':')[0]!, f = FABRIC[kind];
  if (m.userData.fabric) return m; // two meshes, one material: again would drop what grimy() added
  m.side = THREE.DoubleSide;
  if (kind === 'velvet') m.envMapIntensity = 0.6;
  if (!f) return m;
  const uniforms = { weaveMap: { value: weave(f.map!) }, weaveTile: { value: scale / f.tile }, weaveBump: { value: f.bump }, weaveScale: { value: scale } };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWeaveAt;\nvarying vec3 vWeaveN;\nvarying mat3 vWeaveView;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWeaveAt = position;\nvWeaveN = normal;\nvWeaveView = normalMatrix;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D weaveMap;\nuniform float weaveTile;\nuniform float weaveBump;\nuniform float weaveScale;\nvarying vec3 vWeaveAt;\nvarying vec3 vWeaveN;\nvarying mat3 vWeaveView;')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  vec3 w = pow(abs(normalize(vWeaveN)), vec3(4.0));
  w /= w.x + w.y + w.z;
  vec3 p = vWeaveAt * weaveTile;
  vec2 x = texture2D(weaveMap, p.zy).xy - 0.5, y = texture2D(weaveMap, p.xz).xy - 0.5, z = texture2D(weaveMap, p.xy).xy - 0.5;
  vec3 bump = w.x * vec3(0.0, x.y, x.x) + w.y * vec3(y.x, 0.0, y.y) + w.z * vec3(z.x, z.y, 0.0);
  normal = normalize(normal + normalize(vWeaveView[0]) * bump.x * weaveBump + normalize(vWeaveView[1]) * bump.y * weaveBump + normalize(vWeaveView[2]) * bump.z * weaveBump);
  // the weave's valleys a little darker, so cloth reads as cloth in flat light
  diffuseColor.rgb *= 1.0 + 0.5 * dot(w, vec3(x.x + x.y, y.x + y.y, z.x + z.y));
}`,
      );
    // a suiting's basket weave in two tones, faded out where it gets finer than the pixels
    if (kind === 'hopsack')
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  vec2 q = vec2(vWeaveAt.x + vWeaveAt.z, vWeaveAt.y) * weaveScale / 0.0032;
  float fine = 1.0 - smoothstep(0.25, 0.7, max(fwidth(q.x), fwidth(q.y)));
  vec2 c = floor(q);
  diffuseColor.rgb *= 1.0 + fine * (0.45 * (mod(c.x + c.y, 2.0) - 0.5) + 0.3 * (fract(sin(dot(c, vec2(12.99, 78.23))) * 43758.5) - 0.5));
}`,
      );
    if (kind === 'flannel')
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  vec2 q = vec2(vWeaveAt.x + vWeaveAt.z * 0.5, vWeaveAt.y) * weaveScale / 0.045;
  vec2 broad = step(0.62, fract(q)), thin = step(0.92, fract(q + 0.31));
  diffuseColor.rgb *= 1.0 - 0.3 * (broad.x + broad.y);
  diffuseColor.rgb += vec3(0.09, 0.07, 0.04) * max(thin.x, thin.y);
}`,
      );
  };
  m.customProgramCacheKey = () => `owyn-fabric-${kind}`;
  m.userData.fabric = { kind, scale }; // for the node material (src/tsl/)
  return m;
}

/** an attribute as plain floats, taken through `matrix` (the files are quantised) */
function floats(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, matrix: THREE.Matrix4, direction = false) {
  const v = new THREE.Vector3(), out = new Float32Array(3 * a.count), n = new THREE.Matrix3().getNormalMatrix(matrix);
  for (let i = 0; i < a.count; i++) {
    v.fromBufferAttribute(a, i);
    if (direction) v.applyMatrix3(n).normalize();
    else v.applyMatrix4(matrix);
    v.toArray(out, 3 * i);
  }
  return new THREE.BufferAttribute(out, 3);
}

/**
 * Hangs a garment on the body as it was joined to this head (at rest): moved by the difference between this head's neck
 * edge and the one it was built on, then skinned to the body's bones by name.
 */
export function hangGarment(piece: Piece, body: Pick<BodyParts, 'skeleton'>, head: THREE.SkinnedMesh, ringMean: THREE.Vector3): THREE.Group {
  const out = new THREE.Group(), v = new THREE.Vector3();
  out.name = piece.name;
  const built = extrasOf(piece).ringMean;
  const shift = built ? ringMean.clone().sub(new THREE.Vector3(...(built as [number, number, number]))) : new THREE.Vector3();
  const toLocal = head.matrixWorld.clone().invert(), scale = head.matrixWorld.getMaxScaleOnAxis();
  const index = new Map(body.skeleton.bones.map((b, i) => [b.name === 'head-bone' ? rigBone('head') : b.name, i]));
  piece.scene.updateMatrixWorld(true);
  piece.scene.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    mesh.skeleton.update();
    const g = mesh.geometry, n = g.getAttribute('position').count;
    const pos = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).add(shift).applyMatrix4(toLocal).toArray(pos, 3 * i);
    const si = g.getAttribute('skinIndex'), joints = new Uint16Array(4 * n);
    for (let i = 0; i < joints.length; i++) joints[i] = index.get(mesh.skeleton.bones[si.getComponent(i >> 2, i & 3)]!.name) ?? 0;
    const geo = new THREE.BufferGeometry();
    geo.setIndex(g.index);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('skinIndex', new THREE.BufferAttribute(joints, 4));
    geo.setAttribute('skinWeight', g.getAttribute('skinWeight'));
    // how free a collar's points are (src/collar.ts)
    if (g.getAttribute('_flap')) geo.setAttribute('_flap', g.getAttribute('_flap'));
    geo.computeVertexNormals();
    const to = new THREE.SkinnedMesh(geo, grimy(fabric(mesh.material as THREE.MeshStandardMaterial, scale), scale));
    to.name = mesh.name;
    to.matrixAutoUpdate = false;
    to.matrix.copy(head.matrixWorld);
    to.matrixWorldNeedsUpdate = true;
    to.frustumCulled = false;
    out.add(to);
    to.bind(body.skeleton, head.matrixWorld.clone());
  });
  return out;
}

/** The tier's triangles (src/lod.ts). Trousers also come in two drafts: meshes named `*_hi` for the high tier, `*_lo` for the others. */
export function showDetail(root: THREE.Object3D, tier: Tier, mm: number) {
  setLod(root, tier, mm);
  root.traverse((o) => {
    if (/_(hi|lo)$/.test(o.name)) o.visible = o.name.endsWith('_hi') === (tier === 'high');
  });
}

/** A hat or glasses in the head's space at rest (the head bone's), moved and scaled to this head's eyes. */
export function headPiece(piece: Piece, eyeMid: THREE.Vector3, unit: number): THREE.Group {
  const out = new THREE.Group();
  out.name = piece.name;
  const built = extrasOf(piece);
  const fit = new THREE.Matrix4()
    .makeTranslation(eyeMid)
    .scale(new THREE.Vector3().setScalar(unit / built.unit))
    .multiply(new THREE.Matrix4().makeTranslation(-built.eyeMid[0]!, -built.eyeMid[1]!, -built.eyeMid[2]!));
  piece.scene.updateMatrixWorld(true);
  piece.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const at = fit.clone().multiply(mesh.matrixWorld);
    const geo = new THREE.BufferGeometry();
    geo.setIndex(mesh.geometry.index);
    geo.setAttribute('position', floats(mesh.geometry.getAttribute('position'), at));
    geo.computeVertexNormals();
    const m = mesh.material as THREE.MeshStandardMaterial;
    if (m.name.startsWith('lens:')) out.add(...lenses(geo, m));
    else {
      // fabric() works in the geometry's units: metres here
      const to = new THREE.Mesh(geo, grimy(fabric(m, 1), 1));
      to.name = mesh.name;
      to.castShadow = !m.name.startsWith('metal:');
      to.receiveShadow = true;
      out.add(to);
    }
  });
  return out;
}

/**
 * Sunglasses: a dark tint that dims the eyes behind it, and over it the room's reflection added on (a single see-through
 * material would dim the reflection with the tint).
 */
export function lenses(geo: THREE.BufferGeometry, from: THREE.MeshStandardMaterial) {
  const tint = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: from.color.clone().multiplyScalar(0.25), transparent: true, opacity: 0.74, depthWrite: false, side: THREE.DoubleSide }));
  tint.name = 'lens-tint';
  const shine = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ color: 0x93a7ad, metalness: 1, roughness: 0.03, envMapIntensity: 1.6, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  shine.name = 'lens-shine';
  tint.renderOrder = 4; // after the hair's soft edges, so hair behind a lens is dimmed too
  shine.renderOrder = 5;
  return [tint, shine];
}

// Eye occlusion for the head (docs/architecture/client.md "Eyes"): the real-time-character treatment that hides the
// hard seam where the lids meet the eyeball. Built on the client from the GLB's eye and lid geometry, so every head
// gets it without art changes:
// - lid margins: per eye, the head vertices that bound the eye opening (upper and lower lid, sampled across the eye),
//   re-evaluated every frame with the head's morph targets, so blinks, squints and lid-follow keys move everything;
// - eyeball shading (`eyeocc`, `eyeedge`): soft occlusion under the upper lid and lashes and a little above the lower
//   lid, and sclera darkening toward the corners, in the eye's fragment shader (no transparency, no extra draw);
// - occlusion band (`eyeocc`): a thin transparent strip straddling the upper-lid seam, darkest on the seam and fading
//   to nothing on both sides, so the lid edge reads as a soft shadow rather than a cut;
// - tearline (`tear`): a wet, blurred strip along the lower-lid margin with a highlight, hiding that intersection.
import * as THREE from 'three';

export type EyeFeatures = { eyeocc: boolean; tear: boolean; eyeedge: boolean };

export const BINS = 13; // samples across the eye opening
export const AZ = 0.85; // rad: half the azimuth range sampled (the opening is narrower; the corners close it)

type Margin = { upper: number[]; lower: number[]; gap: number[] }; // gap: rest opening per bin (rad) // head vertex index per bin (-1: none)

type Eye = {
  mesh: THREE.Mesh;
  centre: THREE.Vector3; // model space, head-fixed
  radius: number;
  margin: Margin;
  upper: Float32Array; // elevation (rad) per bin, current frame
  lower: Float32Array;
  uniforms: Record<string, THREE.IUniform>;
  bands: THREE.Mesh[];
};

/** Spherical coordinates of model-space p around the eye centre: azimuth (x over z), elevation. */
function sph(p: THREE.Vector3, c: THREE.Vector3) {
  const x = p.x - c.x, y = p.y - c.y, z = p.z - c.z;
  return { az: Math.atan2(x, z), el: Math.atan2(y, Math.hypot(x, z)), d: Math.hypot(x, y, z), z };
}

/** Lid-margin vertices around one eye: per azimuth bin, the lowest lid vertex above the opening and the highest below. */
function findMargin(P: THREE.Vector3[], c: THREE.Vector3, r: number): Margin {
  const upper = new Array<number>(BINS).fill(-1), lower = new Array<number>(BINS).fill(-1);
  const ue = new Array<number>(BINS).fill(Infinity), le = new Array<number>(BINS).fill(-Infinity);
  for (let i = 0; i < P.length; i++) {
    const s = sph(P[i]!, c);
    if (s.z <= 0 || s.d < 0.92 * r || s.d > 1.4 * r || Math.abs(s.az) > AZ) continue;
    const b = Math.min(BINS - 1, Math.max(0, Math.round(((s.az + AZ) / (2 * AZ)) * (BINS - 1))));
    if (s.el >= 0 && s.el < ue[b]!) (ue[b] = s.el), (upper[b] = i);
    if (s.el < 0 && s.el > le[b]!) (le[b] = s.el), (lower[b] = i);
  }
  // outside the corners (where the lids meet) both lids sit on one line: the opening is closed there
  const gap = upper.map((u, b) => (u >= 0 && lower[b]! >= 0 ? sph(P[u]!, c).el - sph(P[lower[b]!]!, c).el : 0));
  const mid = gap.indexOf(Math.max(...gap));
  for (const dir of [-1, 1]) {
    let closed = false;
    for (let b = mid; b >= 0 && b < BINS; b += dir) {
      if (gap[b]! < 0.04) closed = true;
      if (closed) (upper[b] = lower[b] = -1), (gap[b] = 0);
    }
  }
  return { upper, lower, gap };
}

/** In-place 3-tap median: one stray lid vertex in a bin would spike the strips. */
function median3(a: Float32Array) {
  const c = Array.from(a);
  for (let i = 1; i < a.length - 1; i++) a[i] = Math.max(Math.min(c[i - 1]!, c[i]!), Math.min(Math.max(c[i - 1]!, c[i]!), c[i + 1]!));
}

/** Azimuths where the rest opening closes (interpolated between bins). */
function corners(gap: number[]) {
  const az = (b: number) => -AZ + (2 * AZ * b) / (BINS - 1);
  const open = gap.map((g) => g > 0.04);
  const first = open.indexOf(true), last = open.lastIndexOf(true);
  if (first < 0) return new THREE.Vector2(-0.6, 0.6);
  const step = (2 * AZ) / (BINS - 1);
  return new THREE.Vector2(az(first) - step * 0.5, az(last) + step * 0.5);
}

/** Model-space position of head vertex i with the head's current morph influences (glTF: relative targets). */
function morphed(head: THREE.Mesh, i: number, out: THREE.Vector3) {
  const g = head.geometry;
  out.fromBufferAttribute(g.getAttribute('position') as THREE.BufferAttribute, i);
  const targets = g.morphAttributes.position;
  const infl = head.morphTargetInfluences;
  if (targets && infl) {
    for (let k = 0; k < targets.length; k++) {
      const w = infl[k]!;
      if (w === 0) continue;
      const t = targets[k]!;
      out.x += t.getX(i) * w;
      out.y += t.getY(i) * w;
      out.z += t.getZ(i) * w;
    }
  }
  return out.applyMatrix4(head.matrix);
}

const EYE_PARS = /* glsl */ `
uniform float eyeUpper[${BINS}];
uniform float eyeLower[${BINS}];
uniform vec3 eyeCentreW;
uniform mat3 eyeBasisW; // head-fixed eye frame -> world (x right, y up, z forward)
uniform vec3 eyeOn; // occlusion, sclera edge, tearline (for the lower-lid wetness)
uniform vec2 eyeCorners; // azimuth of the two corners at rest (rad)
varying vec3 vEyeW;
float eyeLid( float arr[${BINS}], float az ) {
  float f = clamp( ( az + ${AZ.toFixed(3)} ) / ${(2 * AZ).toFixed(3)} * ${(BINS - 1).toFixed(1)}, 0.0, ${(BINS - 1).toFixed(1)} );
  int i = int( floor( f ) );
  int j = min( i + 1, ${BINS - 1} );
  float a = 0.0, b = 0.0;
  for ( int k = 0; k < ${BINS}; k++ ) { if ( k == i ) a = arr[k]; if ( k == j ) b = arr[k]; }
  return mix( a, b, fract( f ) );
}
`;

// occlusion factors from the fragment's place in the eye opening (head-fixed, so it doesn't turn with the gaze)
const EYE_FRAGMENT = /* glsl */ `
{
  vec3 d = normalize( transpose( eyeBasisW ) * ( vEyeW - eyeCentreW ) );
  float az = atan( d.x, d.z ), el = asin( clamp( d.y, -1.0, 1.0 ) );
  float up = eyeLid( eyeUpper, az ), lo = eyeLid( eyeLower, az );
  float du = up - el, dl = el - lo; // rad below the upper lid / above the lower lid
  float open = max( up - lo, 0.02 );
  float occ = 1.0;
  // upper lid and lash shadow: deep at the seam, gone ~0.35 rad (4 mm) down; the lower lid casts much less
  occ *= 1.0 - eyeOn.x * 0.5 * ( 1.0 - smoothstep( 0.0, min( 0.26, open * 0.5 ), du ) );
  // faint streaks past it, where the light comes between the lashes
  float lash = smoothstep( 0.3, 0.9, 0.5 + 0.5 * sin( az * 88.0 + 2.5 * sin( az * 21.0 ) ) );
  occ *= 1.0 - eyeOn.x * 0.18 * lash * ( 1.0 - smoothstep( 0.08, min( 0.36, open * 0.7 ), du ) );
  occ *= 1.0 - eyeOn.x * 0.25 * ( 1.0 - smoothstep( 0.0, min( 0.1, open * 0.3 ), dl ) );
  // sclera toward the corners: darker and a little warmer (the lids' shadow and the caruncle's tint)
  float eyeHalf = 0.5 * ( eyeCorners.y - eyeCorners.x );
  float corner = smoothstep( 0.45, 1.0, abs( az - 0.5 * ( eyeCorners.x + eyeCorners.y ) ) / eyeHalf );
  vec3 edge = mix( vec3( 1.0 ), vec3( 0.62, 0.52, 0.5 ), eyeOn.y * corner );
  reflectedLight.directDiffuse *= occ * edge;
  reflectedLight.indirectDiffuse *= occ * edge;
  reflectedLight.directSpecular *= occ * occ; // no catchlight in the lid's shadow
  reflectedLight.indirectSpecular *= occ * occ * mix( 1.0, 0.6, eyeOn.y * corner );
  #ifdef USE_CLEARCOAT
    clearcoatSpecularDirect *= occ * occ;
    clearcoatSpecularIndirect *= occ * occ * mix( 1.0, 0.6, eyeOn.y * corner );
  #endif
}
`;

function patchEye(m: THREE.Material, uniforms: Record<string, THREE.IUniform>) {
  const prev = m.onBeforeCompile;
  const prevKey = m.customProgramCacheKey.bind(m);
  m.onBeforeCompile = (s, r) => {
    prev?.call(m, s, r);
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vEyeW;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvEyeW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${EYE_PARS}`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n${EYE_FRAGMENT}`);
  };
  m.customProgramCacheKey = () => prevKey() + '|eye-occ-2';
  m.userData.eye = uniforms; // for the node material (src/tsl/)
  m.needsUpdate = true;
}

// band profile across the strip (eye side -> seam -> skin side): positions in rad off the margin, and alpha
const ROWS = [
  { off: -1, a: 0 }, // toward the opening (scaled per band)
  { off: -0.35, a: 0.55 },
  { off: 0, a: 1 },
  { off: 1, a: 0 }, // over the lid
];

function makeBand(color: THREE.Color, mat: THREE.Material, gap: number[], seamA = 1) {
  const g = new THREE.BufferGeometry();
  const n = BINS * ROWS.length;
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
  const col = new Float32Array(n * 4);
  for (let b = 0; b < BINS; b++)
    ROWS.forEach((row, k) => {
      const fade = THREE.MathUtils.smoothstep(gap[b]!, 0.04, 0.3); // thin out into the corners
      col.set([color.r, color.g, color.b, (row.off === 0 ? seamA : row.a) * fade], (b * ROWS.length + k) * 4);
    });
  g.setAttribute('color', new THREE.BufferAttribute(col, 4));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
  const idx: number[] = [];
  for (let b = 0; b < BINS - 1; b++)
    for (let k = 0; k < ROWS.length - 1; k++) {
      const a = b * ROWS.length + k, c = (b + 1) * ROWS.length + k;
      idx.push(a, c, a + 1, a + 1, c, c + 1);
    }
  g.setIndex(idx);
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = false;
  mesh.renderOrder = 2; // after the eyes and skin, before the hair edges
  return mesh;
}

function bandMaterial(kind: 'occ' | 'tear') {
  const common = { vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, side: THREE.DoubleSide };
  if (kind === 'occ') return new THREE.MeshBasicMaterial({ ...common, color: 0xffffff, opacity: 0.4 });
  // wet meniscus: mostly a soft specular sheen over a faint pink tint
  return new THREE.MeshStandardMaterial({ ...common, color: 0xffffff, roughness: 0.15, metalness: 0, opacity: 0.35 });
}

/**
 * Installs the eye occlusion on a parsed head (after the skin bake; the eye material is cloned per eye so each has
 * its own lid uniforms). Returns null when the head has no `head` + `eye-L`/`eye-R` meshes.
 */
export function setupEyes(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const head = root.getObjectByName('head') as THREE.Mesh | undefined;
  const nodes = ['eye-L', 'eye-R'].map((n) => root.getObjectByName(n) as THREE.Mesh | undefined);
  if (!head?.isMesh || nodes.some((n) => !n?.isMesh) || head.parent !== root) return null;
  const pos = head.geometry.getAttribute('position');
  const P = Array.from({ length: pos.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(head.matrix));
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const on = { value: new THREE.Vector3(1, 1, 1) };
  const occMat = bandMaterial('occ');
  const tearMat = bandMaterial('tear');
  const group = new THREE.Group();
  group.name = 'eye-occlusion';
  root.add(group);

  const eyes: Eye[] = nodes.map((node, side) => {
    const mesh = node!;
    mesh.geometry.computeBoundingSphere();
    const bs = mesh.geometry.boundingSphere!;
    const m = new THREE.Matrix4().multiplyMatrices(toRoot, mesh.matrixWorld);
    const centre = bs.center.clone().applyMatrix4(m);
    const radius = bs.radius * new THREE.Vector3().setFromMatrixScale(m).x;
    const margin = findMargin(P, centre, radius);
    // one material per eye (both share the glTF material): same program, own uniforms
    mesh.material = (mesh.material as THREE.Material).clone();
    const uniforms = {
      eyeUpper: { value: new Float32Array(BINS) },
      eyeLower: { value: new Float32Array(BINS) },
      eyeCentreW: { value: new THREE.Vector3() },
      eyeBasisW: { value: new THREE.Matrix3() },
      eyeOn: on,
      eyeCorners: { value: corners(margin.gap) },
    };
    patchEye(mesh.material as THREE.Material, uniforms);
    // occlusion: peak on the eyeball side, lighter on the seam itself, where the lash roots already darken the lid line
    const bands = [makeBand(new THREE.Color(0, 0, 0), occMat, margin.gap, 0.5), makeBand(new THREE.Color(1, 0.88, 0.86), tearMat, margin.gap)];
    bands[0]!.name = `eye-occ-${side ? 'R' : 'L'}`;
    bands[1]!.name = `eye-tear-${side ? 'R' : 'L'}`;
    for (const b of bands) b.userData.eyeBand = true;
    group.add(...bands);
    return { mesh, centre, radius, margin, upper: uniforms.eyeUpper.value, lower: uniforms.eyeLower.value, uniforms, bands };
  });

  const v = new THREE.Vector3(), q = new THREE.Vector3();
  const rot = new THREE.Matrix3();
  let frame = -1;
  function update() {
    rot.setFromMatrix4(root.matrixWorld);
    for (const e of eyes) {
      for (let b = 0; b < BINS; b++) {
        const iu = e.margin.upper[b]!, il = e.margin.lower[b]!;
        e.upper[b] = iu >= 0 ? sph(morphed(head!, iu, v), e.centre).el : NaN;
        e.lower[b] = il >= 0 ? sph(morphed(head!, il, v), e.centre).el : NaN;
        if (e.lower[b]! > e.upper[b]!) e.lower[b] = e.upper[b]!; // closed
      }
      // closed bins (beyond the corners, or a bin without lid vertices): both lids on the nearest open bin's midline
      for (let b = 0; b < BINS; b++) {
        if (!Number.isNaN(e.upper[b]!) && !Number.isNaN(e.lower[b]!)) continue;
        let k = b;
        for (let r = 1; r < BINS && (Number.isNaN(e.upper[k]!) || Number.isNaN(e.lower[k]!)); r++) k = [b - r, b + r].find((x) => x >= 0 && x < BINS && e.margin.upper[x]! >= 0 && e.margin.lower[x]! >= 0) ?? k;
        // extend the nearest open bin flat (hidden under the skin there; the bands fade out by then)
        e.upper[b] = Number.isNaN(e.upper[k]!) ? 0.2 : e.upper[k]!;
        e.lower[b] = Number.isNaN(e.lower[k]!) ? -0.3 : e.lower[k]!;
      }
      median3(e.upper);
      median3(e.lower);
      (e.uniforms.eyeCentreW!.value as THREE.Vector3).copy(e.centre).applyMatrix4(root.matrixWorld);
      (e.uniforms.eyeBasisW!.value as THREE.Matrix3).copy(rot);
      // strips: rows at elevation offsets from the margin, eye side on the eyeball (r + 0.3 mm), skin side lifted
      const [occ, tear] = e.bands;
      for (const [band, lid, dir, width] of [
        [occ!, e.upper, -1, 0.18],
        [tear!, e.lower, 1, 0.07],
      ] as const) {
        const arr = band.geometry.getAttribute('position') as THREE.BufferAttribute;
        const nrm = band.geometry.getAttribute('normal') as THREE.BufferAttribute;
        for (let b = 0; b < BINS; b++) {
          const az = -AZ + (2 * AZ * b) / (BINS - 1);
          ROWS.forEach((row, k) => {
            // toward the opening: eyeball surface; over the lid: rising off it (the lid's thickness)
            const el = lid[b]! + (row.off < 0 ? -dir * row.off * width : dir * -row.off * width * 0.35);
            const r = e.radius * (row.off <= 0 ? 1.012 : 1.1);
            q.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(r).add(e.centre);
            arr.setXYZ(b * ROWS.length + k, q.x, q.y, q.z);
            q.sub(e.centre).normalize(); // smooth eyeball normals (a folded strip would glint)
            nrm.setXYZ(b * ROWS.length + k, q.x, q.y, q.z);
          });
        }
        arr.needsUpdate = nrm.needsUpdate = true;
      }
    }
  }
  // once per frame, before the eyes draw (the head's morph influences are set by then)
  for (const e of eyes) {
    const prev = e.mesh.onBeforeRender;
    e.mesh.onBeforeRender = (renderer, ...rest) => {
      prev.call(e.mesh, renderer, ...rest);
      const f = renderer.info.render.frame;
      if (f === frame) return;
      frame = f;
      update();
    };
  }
  update();

  return {
    eyes: eyes.map((e) => ({ radius: e.radius, upper: [...e.upper], lower: [...e.lower] })),
    set(f: EyeFeatures) {
      on.value.set(f.eyeocc ? 1 : 0, f.eyeedge ? 1 : 0, f.tear ? 1 : 0);
      for (const e of eyes) {
        e.bands[0]!.visible = f.eyeocc;
        e.bands[1]!.visible = f.tear;
      }
    },
    update,
  };
}

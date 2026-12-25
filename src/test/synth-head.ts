// A small synthetic head for tests (no photos, no scan): skull with lids, eyes, teeth, tongue and hair cards, with the
// attributes and names the real GLBs carry.
import * as THREE from 'three';

export const KEYS = [
  'jawOpen', 'eyeBlinkLeft', 'eyeBlinkRight', 'mouthSmileLeft', 'mouthSmileRight', 'browInnerUp', 'browOuterUpLeft',
  'browOuterUpRight', 'lipClosed', 'lipUpperUp', 'lipLowerDown', 'viseme_PP', 'viseme_aa', 'mouthFunnel', 'mouthPucker',
  'corrWorry', 'eyeSquintLeft', 'noseSneerLeft',
];
export const EYES = { L: [0.03, 0.13, 0.07], R: [-0.03, 0.13, 0.07] } as const;
export const EYE_RADIUS = 0.012;

export function headMesh({ keys = KEYS, beard = true, lids = true } = {}) {
  const sphere = new THREE.SphereGeometry(0.09, 40, 30).scale(0.8, 1.1, 0.95).translate(0, 0.11, 0);
  const pos = Array.from(sphere.getAttribute('position').array as Float32Array);
  const nrm = Array.from(sphere.getAttribute('normal').array as Float32Array);
  const uv = Array.from(sphere.getAttribute('uv').array as Float32Array);
  const idx = Array.from(sphere.getIndex()!.array);
  if (lids)
    for (const [x, y, z] of Object.values(EYES)) {
      const first = pos.length / 3, n = 25;
      // each lid: the margin row, facing the other lid, and a row behind it facing out of the eye
      for (const side of [1, -1]) {
        const base = pos.length / 3;
        for (const row of [0, 1])
          for (let i = 0; i < n; i++) {
            const az = -0.84 + (1.68 * i) / (n - 1), el = side * (0.4 * Math.max(0.02, 1 - (az / 0.84) ** 2) + row * 0.15), r = EYE_RADIUS * 1.2;
            const d = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)] as const;
            pos.push(x + r * d[0], y + r * d[1], z + r * d[2]);
            nrm.push(...(row ? d : ([0, -side, 0] as const)));
            uv.push(0.5 + d[0] * 0.1, 0.6 + d[1] * 0.1);
          }
        for (let i = 0; i < n - 1; i++) {
          const [a, b] = side > 0 ? [base + i, base + n + i] : [base + n + i, base + i];
          idx.push(a, a + 1, b, a + 1, b + 1, b);
        }
      }
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  const n = pos.length / 3;
  if (beard) {
    const dens = new Float32Array(n), flow = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) {
      const [x, y, z] = [pos[3 * i]!, pos[3 * i + 1]!, pos[3 * i + 2]!];
      dens[i] = y < 0.075 && z > 0.02 && Math.abs(x) < 0.07 ? 0.9 : 0;
      flow[3 * i + 1] = -1;
    }
    g.setAttribute('_beard', new THREE.BufferAttribute(dens, 1));
    g.setAttribute('_beardflow', new THREE.BufferAttribute(flow, 3));
  }
  g.morphTargetsRelative = true;
  g.morphAttributes.position = keys.map((k, j) => {
    const d = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) {
      const y = pos[3 * i + 1]!, z = pos[3 * i + 2]!;
      const near = k.startsWith('eye') || k.startsWith('brow') ? y > 0.12 : y < 0.09;
      if (near && z > 0.04) d[3 * i + 1] = (j % 2 ? 1 : -1) * 0.002;
    }
    return new THREE.BufferAttribute(d, 3);
  });
  const head = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: new THREE.Texture() }));
  head.name = 'head';
  head.morphTargetInfluences = keys.map(() => 0);
  head.morphTargetDictionary = Object.fromEntries(keys.map((k, i) => [k, i]));
  return head;
}

/** Quad cards, root at the bottom of the atlas tile. */
export function cards(list: Array<{ col: number; row?: number; root: [number, number, number]; along: [number, number, number] }>, name: string, material: THREE.Material) {
  const pos: number[] = [], uv: number[] = [], nrm: number[] = [], col: number[] = [], idx: number[] = [];
  for (const c of list) {
    const b = pos.length / 3, u0 = (c.col + 0.2) / 16, u1 = (c.col + 0.8) / 16, q = (c.row ?? 2) / 4;
    for (let k = 0; k < 3; k++) {
      const t = k / 2;
      for (const [dx, u] of [[-0.0005, u0], [0.0005, u1]] as const) {
        pos.push(c.root[0] + dx + c.along[0] * t, c.root[1] + c.along[1] * t, c.root[2] + c.along[2] * t);
        uv.push(u, q + 0.24 - 0.23 * t);
        nrm.push(0, 0, 1);
        col.push(0.5, 0.5, 0.5);
      }
    }
    for (const k of [0, 2]) idx.push(b + k, b + k + 1, b + k + 2, b + k + 1, b + k + 3, b + k + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  const m = new THREE.Mesh(g, material);
  m.name = name;
  return m;
}

export function hairMeshes() {
  const mat = new THREE.MeshStandardMaterial({ alphaTest: 0.4, map: new THREE.Texture() });
  mat.name = 'synthetic-hair';
  const scalp = [], facial = [];
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2;
    scalp.push({ col: i % 10, root: [0.06 * Math.sin(a), 0.19 + (i % 3) * 0.01 - (i % 7 === 0 ? 0.08 : 0), 0.06 * Math.cos(a)] as [number, number, number], along: [0, 0.015, 0.004] as [number, number, number] });
  }
  for (let i = 0; i < 40; i++) {
    const x = -0.03 + (0.06 * i) / 39;
    for (const y of [0.08, 0.084, 0.088, 0.092]) {
      const z = 0.0855 * Math.sqrt(1 - ((y - 0.11) / 0.099) ** 2 - (x / 0.072) ** 2);
      facial.push({ col: 12, root: [x, y, z] as [number, number, number], along: [0, -0.006, 0.001] as [number, number, number] });
    }
    facial.push({ col: 10 + (i % 2), root: [x, 0.05, 0.075] as [number, number, number], along: [0, -0.008, 0.002] as [number, number, number] });
  }
  for (const side of [1, -1]) {
    for (let i = 0; i < 80; i++) {
      const x = side * (0.015 + (0.032 * (i % 20)) / 19), y = 0.145 + (0.006 * Math.floor(i / 20)) / 3;
      facial.push({ col: 14, root: [x, y, 0.082] as [number, number, number], along: [side * 0.004, 0.002, 0] as [number, number, number] });
    }
    for (let i = 0; i < 20; i++) {
      const az = -0.6 + (1.2 * i) / 19;
      for (const up of [1, -1])
        facial.push({ col: 15, row: 3, root: [side * 0.03 + Math.sin(az) * 0.0125, 0.13 + up * 0.0045 * (1 - (az / 0.84) ** 2), 0.07 + Math.cos(az) * 0.0123] as [number, number, number], along: [0, up * 0.004, 0.003] as [number, number, number] });
    }
  }
  return [cards(scalp, 'hair', mat), cards(facial, 'facial-hair', mat)];
}

export function eyeMesh(name: 'eye-L' | 'eye-R', material = new THREE.MeshPhysicalMaterial()) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(EYE_RADIUS, 16, 12), material);
  m.name = name;
  m.position.fromArray(EYES[name.slice(-1) as 'L' | 'R']);
  return m;
}

function mouthPart(name: string, y: number) {
  const g = new THREE.BoxGeometry(0.03, 0.006, 0.008);
  g.setAttribute('_mouth', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 3).fill(0.5), 3));
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial());
  m.name = name;
  m.position.set(0, y, 0.07);
  return m;
}

/** The whole head as a GLB would give it. */
export function synthHead(opts: Parameters<typeof headMesh>[0] & { hair?: boolean } = {}) {
  const root = new THREE.Group();
  const eye = new THREE.MeshPhysicalMaterial();
  root.add(headMesh(opts), eyeMesh('eye-L', eye), eyeMesh('eye-R', eye), mouthPart('teeth-upper', 0.066), mouthPart('tongue', 0.058));
  if (opts.hair !== false) root.add(...hairMeshes());
  root.updateMatrixWorld(true);
  return root;
}

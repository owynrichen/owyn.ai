// Builds the wardrobe (docs/art/wardrobe.md): garments on the body's surface and skeleton, hats and glasses on the head.
// Everything is computed from public/models/head.glb and body.glb (geometry only), so a new head or body needs one run.
//   npx tsx tools/wardrobe/build.ts [--head <glb>] [--body <glb>] [--out public/models/wardrobe] [--raw]
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, statSync } from 'node:fs';
import { neckRing } from '../../src/body.ts';
import { loadMeshes, worldPos } from '../lipsync/geom.ts';
import { fit, LEG_BONES, LEG_PARENTS } from './fit.ts';
import { lowerGarments, SOLE } from './legs.ts';
import { garments } from './garments.ts';
import { headItems } from './headitems.ts';
import { writeGlb } from './glb.ts';

const args = process.argv.slice(2);
const opt = (k: string, d: string) => (args.includes(k) ? args[args.indexOf(k) + 1]! : d);
const headFile = opt('--head', 'public/models/head.glb');
const f = await fit(headFile, opt('--body', 'public/models/body.glb'));
const out = opt('--out', 'public/models/wardrobe');
mkdirSync(out, { recursive: true });

const meshes = await loadMeshes(headFile);
const at = worldPos(meshes.get('head')!);
const ring = neckRing(meshes.get('head') as never, at)!;
const ringMean = [0, 1, 2].map((k) => ring.reduce((s, v) => s + at[3 * v[0]! + k]!, 0) / ring.length);
const info = { eyeMid: f.eyeMid, unit: f.unit };

const save = (name: string, parts: Parameters<typeof writeGlb>[1], extras: Record<string, unknown>, rig: Partial<Parameters<typeof writeGlb>[2]> = {}) => {
  const file = `${out}/${name}.glb`, raw = `${out}/${name}.raw.glb`;
  writeGlb(raw, parts, { ...info, boneAt: f.boneAt, ...rig, extras: { ...info, ...extras } });
  if (args.includes('--raw')) return;
  execFileSync('npx', ['-y', '@gltf-transform/cli@4', 'optimize', raw, file, '--compress', 'meshopt', '--texture-compress', 'false', '--simplify', 'false', '--join', 'false', '--flatten', 'false', '--palette', 'false', '--instance', 'false'], { stdio: 'pipe' });
  rmSync(raw);
  const tris = parts.reduce((s, p) => s + p.mesh.F.length, 0);
  console.log(`${name.padEnd(16)} ${String(tris).padStart(6)} triangles  ${(statSync(file).size / 1024).toFixed(0).padStart(4)} KB`);
};

for (const [name, parts] of Object.entries(garments(f))) save(name, parts, { ringMean });
const legRig = { bones: LEG_BONES, parents: LEG_PARENTS, boneAt: f.legs.joints };
// `floor`: where the soles stand, face mm from the eyes (the framing and the floor of the rooms follow it)
for (const [name, parts] of Object.entries(lowerGarments(f.legs))) save(name, parts, { ringMean, floor: f.legs.floor - SOLE }, legRig);
for (const [name, item] of Object.entries(headItems(f))) save(name, item.parts, { clip: item.clip });

#!/usr/bin/env node
// Post-process and verify a head GLB (owyn-export §5).
//   node tools/art-glb.mjs fix   <in.glb> <out.glb> [sceneName]   keep one scene, strip Blender ".NNN" suffixes and asset-id prefixes,
//                                                                  hair materials -> alpha MASK (cutoff 0.4), double-sided
//   node tools/art-glb.mjs check <file.glb>                        list meshes/targets, verify the 67 required names
//   node tools/art-glb.mjs room  <dir> <out>                       a room of tools/blender/rooms.py: <dir>/room.raw.glb ->
//                                                                  <out>.glb (meshopt), <dir>/atlas.png -> <out>.webp (cwebp)
//   node tools/art-glb.mjs prop  <in.glb> <out.glb>                a prop with plain materials: joined, meshopt
// gltf-transform and meshoptimizer aren't repo deps: point GLTF_TRANSFORM_DIR at a folder where
// `npm i @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 meshoptimizer` was run.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = process.env.GLTF_TRANSFORM_DIR;
if (!dir) {
  console.error('set GLTF_TRANSFORM_DIR (see header)');
  process.exit(2);
}
const req = createRequire(path.join(path.resolve(dir), 'package.json'));
const load = (m) => import(pathToFileURL(req.resolve(m)).href);
const { NodeIO } = await load('@gltf-transform/core');
const { ALL_EXTENSIONS } = await load('@gltf-transform/extensions');
const { prune } = await load('@gltf-transform/functions');
const { MeshoptDecoder, MeshoptEncoder } = await load('meshoptimizer');
await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

const ARKIT = `browDownLeft browDownRight browInnerUp browOuterUpLeft browOuterUpRight cheekPuff cheekSquintLeft
cheekSquintRight eyeBlinkLeft eyeBlinkRight eyeLookDownLeft eyeLookDownRight eyeLookInLeft eyeLookInRight
eyeLookOutLeft eyeLookOutRight eyeLookUpLeft eyeLookUpRight eyeSquintLeft eyeSquintRight eyeWideLeft eyeWideRight
jawForward jawLeft jawOpen jawRight mouthClose mouthDimpleLeft mouthDimpleRight mouthFrownLeft mouthFrownRight
mouthFunnel mouthLeft mouthLowerDownLeft mouthLowerDownRight mouthPressLeft mouthPressRight mouthPucker mouthRight
mouthRollLower mouthRollUpper mouthShrugLower mouthShrugUpper mouthSmileLeft mouthSmileRight mouthStretchLeft
mouthStretchRight mouthUpperUpLeft mouthUpperUpRight noseSneerLeft noseSneerRight tongueOut`.split(/\s+/);
const FACE = ['corrWorry', 'corrSmileSquintLeft', 'corrSmileSquintRight'];
const VISEMES = 'sil PP FF TH DD kk CH SS nn RR aa E I O U'.split(' ').map((v) => `viseme_${v}`);
const REQUIRED = [...ARKIT, ...VISEMES];
// tools/blender/mouth_keys.py NEW (a10 / b3 and later)
const LIPSYNC = `lipRound lipSpread lipClosed lipSeal lipTuck lipFlare lipUpperUp lipLowerDown
tongueTipUp tongueTipForward tongueBack`.split(/\s+/);
// tools/blender/expr_keys.py NEW (b16 and later)
const EXPR = `noseFlareLeft noseFlareRight lipBite lipRollUpper lipRollLower lipCurlUpper lipCurlLower cheekSuckLeft cheekSuckRight
mouthSmirkLeft mouthSmirkRight corrSmileJawLeft corrSmileJawRight corrSmileShutLeft corrSmileShutRight`.split(/\s+/);
// also drop an asset-id prefix on mesh data names (head-owyn-a2-head -> head): datablocks are prefixed in Blender.
// An id may end in the option it shows (head-owyn-b18-eyes)
const strip = (n) => n.replace(/\.\d{3}$/, '').replace(/^head-owyn-[a-z0-9]+-(?:(?:eyes|brows|lips|iris|all|tip|full)-)?/, '');

const [cmd, file, out, sceneName] = process.argv.slice(2);
const doc = await io.read(cmd === 'room' ? path.join(file, 'room.raw.glb') : file);
const root = doc.getRoot();

if (cmd === 'fix') {
  const scenes = root.listScenes();
  const keep = scenes.find((s) => s.getName() === sceneName) ?? scenes[0];
  for (const s of scenes) if (s !== keep) s.dispose();
  root.setDefaultScene(keep);
  await doc.transform(prune());
  for (const x of [...root.listNodes(), ...root.listMeshes()]) x.setName(strip(x.getName()));
  // hair cards: Blender exports alpha as BLEND (sorted, artefacts on overlapping cards); ship alpha-tested,
  // double-sided. The client adds alphaToCoverage on MASK materials (src/head.ts).
  for (const m of root.listMaterials()) {
    if (/hair$/.test(strip(m.getName()))) m.setAlphaMode('MASK').setAlphaCutoff(0.4).setDoubleSided(true);
  }
  await io.write(out, doc);
  console.log(`wrote ${out}: scene "${keep.getName()}", nodes ${root.listNodes().map((n) => n.getName()).join(', ')}`);
} else if (cmd === 'room') {
  const { meshopt, weld } = await load('@gltf-transform/functions');
  await doc.transform(weld(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await io.write(`${out}.glb`, doc);
  execFileSync('cwebp', ['-quiet', '-q', '82', path.join(file, 'atlas.png'), '-o', `${out}.webp`]);
  console.log(`wrote ${out}.glb and ${out}.webp`);
} else if (cmd === 'prop') {
  // a plain-material thing to stand beside him (src/props.ts): <dir>/<name>.raw.glb -> <out>.glb
  const { dedup, join, meshopt, weld } = await load('@gltf-transform/functions');
  await doc.transform(dedup(), join(), weld(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await io.write(out, doc);
  console.log(`wrote ${out}`);
} else if (cmd === 'check') {
  let ok = true;
  for (const m of root.listMeshes()) {
    const names = m.getExtras().targetNames ?? [];
    const tris = m.listPrimitives().reduce((a, p) => a + (p.getIndices()?.getCount() ?? 0) / 3, 0);
    const missing = names.length ? REQUIRED.filter((n) => !names.includes(n)) : [];
    console.log(`${m.getName()}: ${tris} tris, ${names.length} targets${missing.length ? `, MISSING ${missing.join(' ')}` : ''}`);
    if (m.getName() === 'head' && (names.length === 0 || missing.length)) ok = false;
  }
  if (!root.listMeshes().some((m) => m.getName() === 'head')) ok = false;
  const headNames = root.listMeshes().find((m) => m.getName() === 'head')?.getExtras().targetNames ?? [];
  const noLip = LIPSYNC.filter((n) => !headNames.includes(n));
  console.log(noLip.length ? `note: no lip-sync channel keys: ${noLip.join(' ')}` : 'lip-sync channel keys: all present');
  const noFace = FACE.filter((n) => !headNames.includes(n));
  console.log(noFace.length ? `note: no upper-face rig (face_keys.py): ${noFace.join(' ')}` : 'upper-face rig keys: all present');
  const noExpr = EXPR.filter((n) => !headNames.includes(n));
  console.log(noExpr.length ? `note: no expression keys (expr_keys.py, grin_keys.py): ${noExpr.join(' ')}` : 'expression keys: all present');
  console.log(ok ? 'OK: head has all 52 ARKit + 15 viseme targets' : 'FAIL');
  process.exit(ok ? 0 : 1);
} else {
  console.error('usage: art-glb.mjs fix|check|room ...');
  process.exit(2);
}

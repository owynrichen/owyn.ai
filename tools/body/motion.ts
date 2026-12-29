// Writes public/anims/motion.json: Quaternius's CC0 clips (Universal Animation Library 1 and 2, the free Standard packs) on his
// skeleton, only the bones the page moves by them (src/motion.ts), plus how each clip holds the fingers and places the feet.
// The packs are in source/anims/ on the share (ual1.zip, ual2.zip); unpack them and give the two GLBs.
//   npx tsx tools/body/motion.ts <UAL1_Standard.glb> <UAL2_Standard.glb>
import { readFileSync, writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { ArmRig } from '../../src/arms.ts';
import { parseClip, retarget } from '../../src/clips.ts';
import { encode, fromClip, mean, sample, type Clip, type ClipFoot } from '../../src/motion.ts';
import { bone } from '../../src/rig.ts';
import { fit } from '../wardrobe/fit.ts';

/** ours → the library's */
const CLIPS: Record<string, [lib: 0 | 1, name: string]> = {
  stand: [0, 'Idle_Loop'],
  talk: [0, 'Idle_Talking_Loop'],
  sit: [0, 'Sitting_Idle_Loop'],
  'sit-talk': [0, 'Sitting_Talking_Loop'],
  torch: [0, 'Idle_Torch_Loop'],
  rail: [1, 'Idle_Rail_Loop'],
  fold: [1, 'Idle_FoldArms_Loop'],
  phone: [1, 'Idle_TalkingPhone_Loop'],
};

const files = process.argv.slice(2);
if (files.length !== 2) throw new Error('give the two GLBs');
const f = await fit();
const { body, eyeMid } = f.joined, bones = body.skeleton.bones;
body.group.updateMatrixWorld(true);
const arms = ArmRig.of(bones, (v) => v.sub(eyeMid).divideScalar(f.unit), f.shirt.P)!;
const by = (n: string) => bones.find((b) => b.name === bone(n))!;
const out: Record<string, Clip> = {};
for (const [name, [lib, theirs]] of Object.entries(CLIPS)) {
  const file = readFileSync(files[lib]!);
  const source = await parseClip('x', file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer, theirs);
  for (const b of bones) b.quaternion.identity();
  body.group.updateMatrixWorld(true);
  const rest = (n: string) => by(n).getWorldPosition(new THREE.Vector3());
  const [hip0, foot0] = [rest('hips'), [rest('footL'), rest('footR')]];
  const clip = retarget(source, bones);
  const half = clip.duration / 2;
  for (const t of clip.tracks) if (t.name.endsWith('.quaternion')) bones.find((b) => t.name === `${b.name}.quaternion`)!.quaternion.fromArray((t as THREE.QuaternionKeyframeTrack).InterpolantFactoryMethodLinear(undefined as never).evaluate(half) as unknown as number[]);
  body.group.updateMatrixWorld(true);
  const curls = (['L', 'R'] as const).map((s) => arms.curls(s, (n) => by(n).quaternion).map((c) => c.map((v) => +v.toFixed(3)))) as Clip['curls'];
  const feet = (['L', 'R'] as const).map((s, i): ClipFoot => {
    const side = i ? -1 : 1, at = rest(`foot${s}`).sub(rest('hips')).sub(foot0[i]!.clone().sub(hip0));
    const ahead = new THREE.Vector3(0, 0, 1).applyQuaternion(by(`foot${s}`).getWorldQuaternion(new THREE.Quaternion()));
    return { out: +(side * at.x).toFixed(3), fwd: +at.z.toFixed(3), turn: +((side * Math.atan2(ahead.x, ahead.z) * 180) / Math.PI).toFixed(1) };
  }) as Clip['feet'];
  const c = (out[name] = fromClip(clip, curls, feet));
  const m = mean(c), e = new THREE.Euler(), deg = (q: THREE.Quaternion) => (e.setFromQuaternion(q, 'YXZ'), [e.x, e.y, e.z].map((v) => ((v * 180) / Math.PI).toFixed(1)).join(' '));
  const up = new THREE.Quaternion();
  console.log(`\n${name} (${theirs}) ${c.seconds.toFixed(2)} s, ${c.frames} frames; hips ${m.hips.toArray().map((v) => v.toFixed(3)).join(' ')} m; feet ${JSON.stringify(feet)}`);
  for (const b of ['hips', 'root', 'spine', 'chest']) {
    const q = up.multiply(m.turns[b]!).clone();
    let far = 0;
    for (let i = 0; i < 20; i++) {
      const s = sample(c, (i / 20) * c.seconds), w = new THREE.Quaternion();
      for (const n of ['hips', 'root', 'spine', 'chest']) if ((w.multiply(s.turns[n]!), n === b)) break;
      far = Math.max(far, w.angleTo(q));
    }
    console.log(`  ${b.padEnd(6)} pitch yaw roll ${deg(q)}, moving ${((far * 180) / Math.PI).toFixed(1)}`);
  }
  for (const s of ['L', 'R'] as const) {
    const h = arms.read(s, { clavicle: m.turns[`clavicle${s}`]!, upperarm: m.turns[`upperarm${s}`]!, forearm: m.turns[`forearm${s}`]!, hand: m.turns[`hand${s}`]! });
    console.log(`  hand ${s}`, Object.entries(h).map(([k, v]) => `${k} ${v.map((x) => x.toFixed(k === 'at' ? 0 : 2)).join(' ')}`).join('; '), 'clavicle', deg(m.turns[`clavicle${s}`]!));
  }
}
const json = JSON.stringify(encode(out));
writeFileSync('public/anims/motion.json', json + '\n');
console.log(`\npublic/anims/motion.json ${json.length} bytes`);

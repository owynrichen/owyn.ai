// The body's bones by the names Mixamo gives them (docs/architecture/client.md, "Skeleton"), so that clips made for that rig and
// libraries retargeted onto it find them (src/retarget.ts). The code calls a bone by a short name (upperarm + L); files and the
// scene use Mixamo's (`mixamorig:LeftArm`, which three.js loads as `mixamorigLeftArm`). tools/blender/body_build.py writes the
// same table. Helper bones (the forearm's twist, the shoulder's half turn) have no Mixamo counterpart and are left alone by clips.

const SIDES = [['L', 'Left'], ['R', 'Right']] as const;
const FINGER = ['thumb', 'index', 'middle', 'ring', 'pinky'] as const;
const LIMB = [['clavicle', 'Shoulder'], ['upperarm', 'Arm'], ['upperarmhelp', 'ArmHelper'], ['forearm', 'ForeArm'], ['twist', 'ForeArmTwist'], ['hand', 'Hand'], ['thigh', 'UpLeg'], ['shin', 'Leg'], ['foot', 'Foot'], ['toe', 'ToeBase']] as const;

const SHORT_TO_MIXAMO: Record<string, string> = {
  hips: 'Hips', root: 'Spine', spine: 'Spine1', chest: 'Spine2', neck: 'Neck', head: 'Head',
  ...Object.fromEntries(SIDES.flatMap(([s, side]) => [
    ...LIMB.map(([ours, theirs]) => [ours + s, side + theirs]),
    ...FINGER.flatMap((f) => [1, 2, 3].map((i) => [`${f}${i}${s}`, `${side}Hand${f[0]!.toUpperCase()}${f.slice(1)}${i}`])),
  ])),
};

/** the scene's name of a bone called `short` here (dots, as in `upperarm.L`, are dropped) */
export const bone = (short: string) => `mixamorig${SHORT_TO_MIXAMO[short.replace('.', '')] ?? short}`;
/** the name a file carries */
export const fileBone = (short: string) => `mixamorig:${SHORT_TO_MIXAMO[short.replace('.', '')] ?? short}`;
const BACK = new Map(Object.keys(SHORT_TO_MIXAMO).map((s) => [bone(s), s]));
/** the short name of a scene's bone; any other name as it is */
export const shortBone = (name: string) => BACK.get(name) ?? name;

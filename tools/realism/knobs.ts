// Everything the realism loop may turn (docs/art/realism-loop.md "The loop"): range, step, and which checks it should move.
import { HAIR_LOOK, type HairLook } from '../../src/hairlook.ts';

/** cheapest first: `shading` = numbers of the client's shaders, `texture` = post-processing of the skin image (texture.py),
 * `build` = parameters of the Blender build, which an agent runs on the art PC when the loop asks for it */
export type Layer = 'shading' | 'texture' | 'build';
export type Knob = {
  name: string; layer: Layer; min: number; max: number; start: number; step: number;
  /** ids of checks, or their prefixes ending in `.` */
  moves: string[];
  /** a value Owyn chose himself: only turned when asked for by name */
  owyns?: boolean;
  /** build knobs: the script on the share and the parameter it sets */
  script?: string;
};

// SKIN_LOOK's defaults (src/skin.ts needs three.js, so they are repeated here; knobs.test.ts keeps them equal)
const shading: Knob[] = [
  { name: 'rough', start: 1, min: 0.7, max: 1.4, step: 0.12, moves: ['perc.lpips.skin', 'perc.dists.', 'skin.pores', 'skin.saturation'] },
  { name: 'detail', start: 0.09, min: 0, max: 0.25, step: 0.04, moves: ['skin.pores', 'skin.modelling', 'perc.lpips.skin', 'perc.dists.cheek'] },
  { name: 'detailTile', start: 0.55, min: 0.3, max: 1, step: 0.12, moves: ['skin.pores', 'skin.modelling', 'perc.dists.cheek'] },
  { name: 'sheen', start: 0.25, min: 0, max: 0.6, step: 0.12, moves: ['skin.saturation', 'perc.lpips.skin', 'perc.dists.face'] },
].map((k) => ({ ...k, layer: 'shading' }));

const hair = (name: keyof HairLook, min: number, max: number, step: number, moves: string[]): Knob => ({ name, layer: 'shading', start: HAIR_LOOK[name], min, max, step, moves, owyns: true });
const looks: Knob[] = [
  hair('beardLength', 0.4, 1.2, 0.15, ['beard.height', 'beard.outline', 'beard.contactShadow', 'beard.coverage', 'perc.lpips.beard', 'perc.dists.beard']),
  hair('beardChin', 0.6, 1.8, 0.2, ['beard.height', 'beard.outline']),
  hair('beardDensity', 0.3, 1.2, 0.15, ['beard.coverage', 'beard.contrast', 'beard.strands', 'perc.lpips.beard']),
  hair('beardCheekLine', 3, 15, 2, ['beard.coverage', 'beard.edgeWidth', 'hist.jaw']),
  hair('beardDark', 0.4, 1.6, 0.2, ['beard.contrast', 'beard.coverage', 'hist.jaw', 'hist.moustache', 'perc.lpips.beard']),
  hair('beardTips', -0.4, 0.6, 0.15, ['beard.contrast', 'perc.dists.beard']),
  hair('beardVary', 0.6, 2, 0.25, ['beard.contrast', 'beard.strands', 'perc.dists.beard']),
  hair('lashDark', 1, 4, 0.6, ['eyes.lidEdge', 'perc.lpips.eyes']),
];

// texture.py KNOBS
const texture: Knob[] = [
  { name: 'detail', start: 1, min: 0.6, max: 1.8, step: 0.2, moves: ['skin.pores', 'skin.lids.', 'skin.underEye.', 'skin.crowsFeet.', 'skin.canthus.detail', 'skin.corners.', 'skin.lips.detail', 'skin.lipBorder.', 'skin.underBeard.', 'perc.lpips.skin', 'perc.dists.cheek'] },
  { name: 'relief', start: 1, min: 0.6, max: 1.6, step: 0.2, moves: ['skin.modelling', 'skin.eyes.even', 'perc.dists.', 'perc.lpips.skin'] },
  { name: 'mottle', start: 1, min: 0.5, max: 1.8, step: 0.25, moves: ['skin.redBlotch', 'skin.periocular.', 'skin.perioral.'] },
  { name: 'chroma', start: 1, min: 0.75, max: 1.35, step: 0.1, moves: ['skin.saturation', 'hist.cheek', 'skin.lips.bare'] },
  { name: 'even', start: 0, min: 0, max: 0.8, step: 0.2, moves: ['skin.regionTone', 'skin.asymmetry', 'hist.cheek'] },
  { name: 'delight', start: 0, min: 0, max: 1, step: 0.3, moves: ['skin.bakedShade', 'perc.lpips.skin'] },
  // detail around the eyes alone: `detail` raises the cheek more, and the cheek is what the eyes are measured against
  { name: 'eyes', start: 1, min: 0.8, max: 2, step: 0.2, moves: ['skin.lids.', 'skin.underEye.', 'skin.crowsFeet.', 'skin.canthus.detail', 'skin.eyes.even', 'perc.lpips.eyes'] },
].map((k) => ({ ...k, layer: 'texture' }));

// the beard maps and the hair step of tools/blender/head_a4_hair.py (its globals of the same name)
const build: Knob[] = [
  { name: 'EDGE_SOFT', start: 1, min: 0.6, max: 2.5, step: 0.4, moves: ['beard.edgeWidth', 'beard.edgeSpecks', 'beard.edgeJag'] },
  { name: 'SIDEBURN_DENS', start: 1, min: 0.6, max: 1.4, step: 0.2, moves: ['hair.sideburn'] },
  { name: 'CROWN_DENSITY', start: 1, min: 0.8, max: 1.5, step: 0.2, moves: ['hair.scalpGap'] },
  { name: 'LENGTH', start: 1, min: 0.7, max: 1.5, step: 0.2, moves: ['hair.scalpGap'] },
].map((k) => ({ ...k, layer: 'build', script: 'head_a4_hair.py' }));

/** By `<layer>.<name>`: the same word can mean two things on two layers. */
export const KNOBS: Readonly<Record<string, Knob>> = Object.fromEntries([...shading, ...looks, ...texture, ...build].map((k) => [`${k.layer}.${k.name}`, k as Knob]));

export const movesCheck = (k: Knob, id: string) => k.moves.some((m) => (m.endsWith('.') ? id.startsWith(m) : id === m));

export type Values = Record<string, number>;
/** Knob values that differ from the start, as `name:value,...` (render page) or `name=value` (texture.py, build). */
export function settingsOf(values: Values, layer: Layer): Array<[string, number]> {
  return Object.entries(values).flatMap(([id, v]) => (KNOBS[id]!.layer === layer && v !== KNOBS[id]!.start ? [[KNOBS[id]!.name, v] as [string, number]] : []));
}
export const lookOf = (values: Values) => settingsOf(values, 'shading').map(([k, v]) => `${k}:${v}`).join(',');

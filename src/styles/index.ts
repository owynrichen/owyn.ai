// The style stack's passes, one file a style: fetched when a style is first asked for (src/style-control.ts).
import type * as THREE from 'three';
import { STYLES } from '../../shared/styles';
import type { Tier } from '../skin';
import type { Level, StyleMask } from '../style-control';
import { oil } from './oil';
import { pixel } from './pixel';
import { vhs } from './vhs';
import { popart } from './popart';
import { ink } from './ink';
import { portrait } from './portrait';
import { matrix } from './matrix';
import { water } from './water';
import { sketch } from './sketch';
import { comic } from './comic';
import { silent } from './silent';

export type StyleFrame = {
  /** 0: the plain picture, 1: the style */
  mix: number;
  level: Level;
  tier: Tier;
  mask: StyleMask;
  brush?: number;
  /** seconds, for styles that move */
  time: number;
  /** reduced motion: nothing moves by itself */
  still: boolean;
};

export type StylePass = {
  /** draws over what is on the canvas */
  render(frame: StyleFrame): void;
  dispose(): void;
};

const STYLE_PASSES: Record<string, (renderer: THREE.WebGLRenderer, tier: Tier) => Promise<StylePass>> = {
  oil: (renderer, tier) => oil(renderer, tier, STYLES.oil!.brush),
  oldmaster: (renderer, tier) => oil(renderer, tier, STYLES.oldmaster!.brush),
  silent,
  comic,
  sketch,
  watercolour: water,
  matrix,
  portrait,
  ink,
  popart,
  vhs,
  pixel,
};

export function createStyle(id: string, renderer: THREE.WebGLRenderer, tier: Tier): Promise<StylePass> {
  const make = STYLE_PASSES[id];
  return make ? make(renderer, tier) : Promise.reject(new Error(`no such style: ${id}`));
}

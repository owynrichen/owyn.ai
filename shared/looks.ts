// "Grow your hair", "trim your beard": the steps the voice commands move through (docs/architecture/voice-commands.md).
// Level 0 is what the settings say; the others multiply it. The server keeps the level and names the limits, the page
// applies it, for this page view only.
export const HAIR_STEPS = { min: -3, factors: [0.2, 0.4, 0.68, 1, 1.4, 2.4, 4, 6.4] } as const;
export const BEARD_STEPS = { min: -2, factors: [0.3, 0.6, 1, 1.45, 2, 2.75] } as const;
export type Steps = { min: number; factors: readonly number[] };

export const maxLevel = (s: Steps) => s.min + s.factors.length - 1;
export const clampLevel = (s: Steps, level: number) => Math.min(maxLevel(s), Math.max(s.min, Math.round(level)));
/** the length at a level, from the length in the settings, kept within the slider's range */
export function lengthAt(s: Steps, level: number, base: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, base * s.factors[clampLevel(s, level) - s.min]!));
}

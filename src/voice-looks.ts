// What a visitor changed by voice (docs/architecture/voice-commands.md): held for this page view only, over the
// settings, and never saved. A setting changed by hand takes over again (App.ts calls `release`).
import type { SceneChange } from '../shared/protocol';
import { BEARD_STEPS, HAIR_STEPS, lengthAt } from '../shared/looks';
import type { Layers } from './layers';
import { OUTFITS, type Framing, type Wear } from './wardrobe';

export type Held = {
  wear: Partial<Wear>;
  /** length levels, 0 = as the settings say */
  hair: number;
  beard: number;
  honk: boolean | null;
  paint: boolean | null;
  wind: 'fan' | 'off' | null;
  framing: Framing | null;
  /** a style id, or `off`; null: the setting's or the room's own */
  style: string | null;
};

const nothing = (): Held => ({ wear: {}, hair: 0, beard: 0, honk: null, paint: null, wind: null, framing: null, style: null });
/** narrowest first; life size is as wide as he gets */
const FRAMINGS: readonly Framing[] = ['bust', 'waist', 'knees', 'full'];
/** the clown's own strengths (config/wardrobe.json) */
const PAINT = { facepaint: 1, rednose: 0.7 };

export class VoiceLooks {
  held = nothing();

  /** `now`: what is on him, and the framing on screen */
  take(change: SceneChange, now: { wear: Wear; paint: number; framing: Framing }) {
    const h = this.held;
    if (change.wear) {
      // an outfit with its own headgear (the clown's wig) puts it on over what was asked for before
      if (OUTFITS[change.wear.outfit ?? '']?.wear) delete h.wear.hat, delete h.wear.wig;
      Object.assign(h.wear, change.wear);
    }
    for (const part of ['hair', 'beard'] as const) {
      const level = change[part];
      if (level === undefined) continue;
      h[part] = level;
      // so the change can be seen: no wig or hat over the hair, no paint where the beard grows
      if (part === 'hair' && level !== 0) {
        if (now.wear.wig !== 'none') h.wear.wig = 'none';
        if (now.wear.hat !== 'none') h.wear.hat = 'none';
      }
      if (part === 'beard' && level !== 0 && now.paint >= 0.5) h.paint = false;
    }
    if (typeof change.honk === 'boolean') h.honk = change.honk;
    if (change.paint !== undefined) h.paint = change.paint;
    if (change.wind) h.wind = change.wind;
    if (change.style) h.style = change.style;
    if (change.framing === 'full') h.framing = 'full';
    else if (change.framing) {
      const at = now.framing === 'life' ? FRAMINGS.length - 1 : FRAMINGS.indexOf(now.framing);
      h.framing = FRAMINGS[Math.min(FRAMINGS.length - 1, Math.max(0, at + change.framing))]!;
    }
  }

  reset() {
    this.held = nothing();
  }

  /** a setting was changed by hand: what was asked for by voice about it no longer holds */
  release(...keys: Array<keyof Held>) {
    const fresh = nothing();
    for (const k of keys) Object.assign(this.held, { [k]: fresh[k] });
  }

  layers(l: Layers): Layers {
    const p = this.held.paint;
    return p === null ? l : { ...l, facepaint: p ? PAINT.facepaint : 0, rednose: p ? PAINT.rednose : 0 };
  }

  /** the lengths to show, from those in the settings (their slider ranges) */
  lengths(base: { hairLength: number; beardLength: number }, range: Record<'hairLength' | 'beardLength', { min: number; max: number }>) {
    return {
      hairLength: lengthAt(HAIR_STEPS, this.held.hair, base.hairLength, range.hairLength.min, range.hairLength.max),
      beardLength: lengthAt(BEARD_STEPS, this.held.beard, base.beardLength, range.beardLength.min, range.beardLength.max),
    };
  }
}

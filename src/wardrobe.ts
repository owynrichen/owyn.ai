// What he wears (docs/art/wardrobe.md): the catalogue in config/wardrobe.json and the choice by setting and room. Pure;
// src/wear.ts puts it on him.
import catalogue from '../config/wardrobe.json';

export type Slot = 'outfit' | 'hat' | 'glasses' | 'wig';
export type Wear = Record<Slot, string>;
export type Outfit = { label: string; parts: string[]; hideShirt?: boolean; /** what goes with it unless chosen */ wear?: Partial<Wear> };
export type Wig = { label: string; melanin?: number[]; colour?: string; style?: string };

export const OUTFITS = catalogue.outfit as Record<string, Outfit>;
export const HATS = catalogue.hat as Record<string, { label: string }>;
export const GLASSES = catalogue.glasses as Record<string, { label: string }>;
export const WIGS = catalogue.wig as Record<string, Wig>;
export const CATALOGUE: Record<Slot, Record<string, { label: string }>> = { outfit: OUTFITS, hat: HATS, glasses: GLASSES, wig: WIGS };
export const ROOM_WEAR = catalogue.rooms as Record<string, Partial<Wear>>;
export const SLOTS: readonly Slot[] = ['outfit', 'hat', 'glasses', 'wig'];
export const PLAIN_WEAR: Wear = { outfit: 'tshirt', hat: 'none', glasses: 'none', wig: 'none' };

/** An explicit choice wins, then what goes with the outfit, then the room's own, then the T-shirt and nothing else. A wig takes the place of a hat's default. */
export function chooseWear(chosen: Partial<Record<Slot, string | null>>, room: string | null | undefined): Wear {
  const scene = (room && ROOM_WEAR[room]) || {};
  const out = { ...PLAIN_WEAR };
  const outfit = OUTFITS[chosen.outfit ?? scene.outfit ?? '']?.wear ?? {};
  for (const s of SLOTS) {
    const v = chosen[s] ?? outfit[s] ?? scene[s];
    if (v && Object.hasOwn(CATALOGUE[s], v)) out[s] = v;
  }
  if (out.wig !== 'none' && !chosen.hat) out.hat = 'none';
  if (out.hat !== 'none' && !chosen.wig) out.wig = 'none';
  return out;
}

/** garments hang on the body; hats, glasses and wigs don't need it */
export const needsBody = (w: Wear) => w.outfit !== 'tshirt';

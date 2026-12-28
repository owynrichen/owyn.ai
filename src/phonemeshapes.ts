// What each ARPAbet phoneme asks of the mouth, as three separate channels (JALI, Edwards et al. 2016): how far the jaw
// opens, the lip shape, and where the tongue is. Values are 0..1 activations; a rig (lipsync.ts) turns them into a
// head's morph targets. Change a sound's look here.
export type LipShape = {
  round?: number;
  pucker?: number;
  spread?: number;
  flare?: number;
  upper?: number;
  lower?: number;
  /** upper lip and corners down: a long mouth over an open jaw or a rounded vowel */
  drop?: number;
  /** upper lip arched over the lower one */
  arch?: number;
  /** lower lip up over its teeth while the jaw is open */
  cover?: number;
  /** the corners outward, as in the start of a smile */
  wide?: number;
  /** the corners down and a little outward; the upper lip stays */
  down?: number;
  closed?: number;
  tuck?: number;
};
export type TongueShape = { tip?: number; forward?: number; back?: number };
export type Shape = {
  /** jawOpen */
  jaw: number;
  lips?: LipShape;
  tongue?: TongueShape;
  /** how strongly the sound insists on its own lip and jaw shape against its neighbours (default 1) */
  lipDom?: number;
  jawDom?: number;
};

// tongue sounds leave the lips to the vowels around them
const free = { lipDom: 0.25, jawDom: 0.6 };
const tip = (jaw: number): Shape => ({ jaw, lips: { spread: 0.15, upper: 0.25, lower: 0.25 }, tongue: { tip: 1 }, ...free });
const velar: Shape = { jaw: 0.18, lips: { spread: 0.1, upper: 0.2, lower: 0.2 }, tongue: { back: 1 }, ...free };
const bilabial: Shape = { jaw: 0.08, lips: { closed: 1 }, lipDom: 4, jawDom: 0.6 };
// the jaw is TUCK_JAW (mouth.ts), which the rig enforces: any wider and the lip can't reach the teeth
const labiodental: Shape = { jaw: 0.1, lips: { tuck: 1 }, lipDom: 4, jawDom: 2 };
const dental: Shape = { jaw: 0.16, lips: { upper: 0.3, lower: 0.25 }, tongue: { forward: 1 }, lipDom: 0.5 };
const sibilant: Shape = { jaw: 0.03, lips: { spread: 0.4, upper: 0.4, lower: 0.45 }, lipDom: 0.8 };
// lips out and square over closed teeth: no rounding (a small O reads as "oh"), and the teeth stay together
const palatal: Shape = { jaw: 0.03, lips: { flare: 1 }, tongue: { tip: 0.4 }, lipDom: 4, jawDom: 3 };

export const SHAPES: Record<string, Shape> = {
  AA: { jaw: 0.55, lips: { upper: 0.4, lower: 0.35 } },
  AE: { jaw: 0.5, lips: { spread: 0.35, upper: 0.4, lower: 0.35 } },
  AH: { jaw: 0.4, lips: { upper: 0.25, lower: 0.2 }, lipDom: 0.6 },
  AO: { jaw: 0.42, lips: { round: 0.85, pucker: 0.25 }, lipDom: 2 },
  AW: { jaw: 0.52, lips: { upper: 0.35, lower: 0.3 } },
  AY: { jaw: 0.52, lips: { upper: 0.4, lower: 0.35 } },
  EH: { jaw: 0.34, lips: { spread: 0.4, upper: 0.45, lower: 0.3 } },
  ER: { jaw: 0.2, lips: { round: 0.35, flare: 0.35 }, tongue: { back: 0.4 }, lipDom: 1.2 },
  EY: { jaw: 0.3, lips: { spread: 0.5, upper: 0.45, lower: 0.3 } },
  IH: { jaw: 0.2, lips: { spread: 0.5, upper: 0.35, lower: 0.35 }, lipDom: 0.8 },
  IY: { jaw: 0.14, lips: { spread: 0.85, upper: 0.45, lower: 0.45 } },
  OW: { jaw: 0.33, lips: { round: 0.95, pucker: 0.4 }, lipDom: 2.2 },
  OY: { jaw: 0.4, lips: { round: 0.85, pucker: 0.3 }, lipDom: 2 },
  UH: { jaw: 0.18, lips: { round: 0.7, pucker: 0.45 }, lipDom: 1.8 },
  UW: { jaw: 0.1, lips: { round: 0.45, pucker: 0.9 }, lipDom: 2.5 },

  P: bilabial, B: bilabial, M: bilabial,
  F: labiodental, V: labiodental,
  TH: dental, DH: dental,
  T: tip(0.12), D: tip(0.12), N: tip(0.13), L: tip(0.2),
  K: velar, G: velar, NG: velar,
  S: sibilant, Z: sibilant,
  CH: palatal, JH: palatal, SH: palatal, ZH: palatal,
  R: { jaw: 0.12, lips: { round: 0.5, flare: 0.35 }, tongue: { back: 0.3 }, lipDom: 1.2 },
  W: { jaw: 0.08, lips: { round: 0.5, pucker: 1 }, lipDom: 2.5 },
  Y: { jaw: 0.12, lips: { spread: 0.6, upper: 0.2, lower: 0.2 } },
};

// where a diphthong ends up (the track's second item of the same phoneme, with the glide's viseme)
const GLIDES: Record<string, [string, string]> = {
  AW: ['viseme_U', 'UH'], AY: ['viseme_I', 'IH'], EY: ['viseme_I', 'IH'], OW: ['viseme_U', 'UW'], OY: ['viseme_I', 'IH'],
};

// tracks without phonemes (older servers)
const FROM_VISEME: Record<string, string> = {
  viseme_PP: 'P', viseme_FF: 'F', viseme_TH: 'TH', viseme_DD: 'T', viseme_kk: 'K', viseme_CH: 'CH', viseme_SS: 'S',
  viseme_nn: 'N', viseme_RR: 'R', viseme_aa: 'AA', viseme_E: 'EH', viseme_I: 'IH', viseme_O: 'OW', viseme_U: 'UW',
};

/** The shape a track item asks for, or null for silence. */
export function shapeOf(item: { viseme: string; phoneme?: string }, shapes: Record<string, Shape> = SHAPES): Shape | null {
  if (item.viseme === 'viseme_sil') return null;
  const p = item.phoneme && item.phoneme !== 'HH' ? item.phoneme : FROM_VISEME[item.viseme];
  if (!p) return null;
  const glide = GLIDES[p];
  return shapes[glide && item.viseme === glide[0] ? glide[1] : p] ?? null;
}

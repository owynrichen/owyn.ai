// The filler manifest (public/fillers/manifest.json), written by tools/fillers/generate.ts and read by the client.
import type { Viseme } from './protocol';

/** lookup: "let me look that up", only played when the server starts a tool call (turn.slow reason `tool`) */
export type FillerKind = 'breath' | 'short' | 'long' | 'lookup';

export type FillerClip = {
  id: string;
  text: string;
  kind: FillerKind;
  /** noncommittal ("hmm", "so..."): may play before the transcript is known */
  early?: boolean;
  /** relative to /fillers/ */
  file: string;
  bytes: number;
  /** seconds of speech (from the alignment; the decoded audio may be slightly longer) */
  duration: number;
  /** viseme timeline, seconds from the clip's first sample */
  visemes: Viseme[];
  /** ElevenLabs' word timings (from its character alignment), kept so the visemes can be re-derived offline */
  words?: Array<{ word: string; start: number; end: number; pause?: boolean }>;
  /** of voice, model, format and text: regenerated only when this changes */
  hash: string;
};

/** Attract-mode greetings (and the nudge) in the same manifest: who they suit and, optionally, the time of day. */
export type GreetingAudience = 'single' | 'pair' | 'group' | 'any' | 'nudge';
export type GreetingClip = Omit<FillerClip, 'kind' | 'early'> & { audience: GreetingAudience; time?: 'morning' | 'afternoon' | 'evening' };

export type FillerManifest = { clips: FillerClip[]; greetings?: GreetingClip[] };

// The filler manifest (public/fillers/manifest.json), written by tools/fillers/generate.ts and read by the client.
import type { Viseme } from './protocol';

export type FillerKind = 'breath' | 'short' | 'long';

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
  /** of voice, model, format and text: regenerated only when this changes */
  hash: string;
};

export type FillerManifest = { clips: FillerClip[] };

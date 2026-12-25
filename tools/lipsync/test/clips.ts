// Two short test clips (one mapped live from the corpus, one prebaked filler) with their alignments, and an audio decoder
// for the fake browser that "hears" a tone in the middle of each.
import { vi } from 'vitest';
import * as vfs from '../../test/vfs.ts';

export const SECONDS = 0.8;

export function stubAudio() {
  vi.stubGlobal('OfflineAudioContext', class {
    constructor(_channels: number, _length: number, private rate: number) {}
    async decodeAudioData() {
      const pcm = Float32Array.from({ length: Math.round(SECONDS * this.rate) }, (_, i) => (i > this.rate * 0.2 && i < this.rate * 0.6 ? 0.3 * Math.sin(i / 4) : 0));
      return { sampleRate: this.rate, getChannelData: () => pcm };
    }
  });
}

export function clipsInVfs() {
  const track = [{ t: 0.1, viseme: 'viseme_PP', weight: 1, phoneme: 'M' }, { t: 0.3, viseme: 'viseme_aa', weight: 1, phoneme: 'AA', stress: 1 }, { t: 0.6, viseme: 'viseme_sil', weight: 1 }];
  vfs.put('public/fillers/manifest.json', {
    clips: [
      { id: 'hmm', kind: 'think', text: 'ma', file: 'hmm.mp3', words: [{ word: 'ma', start: 0.1, end: 0.6 }], visemes: track },
      { id: 'inhale', kind: 'breath', text: '', file: 'inhale.mp3', words: [{ word: 'x', start: 0, end: 1 }], visemes: [] },
      { id: 'wordless', kind: 'think', text: '', file: 'w.mp3', visemes: [] },
    ],
  });
  vfs.put('tools/lipsync/corpus/corpus.json', [{ id: 'live-1', text: 'ma pa', file: 'live-1.mp3', words: [{ word: 'ma', start: 0.1, end: 0.3, pause: true }, { word: 'pa', start: 0.4, end: 0.6 }] }]);
  vfs.put('public/fillers/hmm.mp3', 'mp3');
  vfs.put('tools/lipsync/corpus/live-1.mp3', 'mp3');
  const phones = [['M', 0.1, 0.2], ['AA1', 0.3, 0.55]];
  vfs.put('tools/lipsync/alignments.json', { hmm: phones, 'live-1': [['M', 0.1, 0.18], ['AA1', 0.18, 0.3], ['P', 0.4, 0.5], ['AA0', 0.5, 0.6]] });
}

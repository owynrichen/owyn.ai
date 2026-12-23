// The conversation state the face expresses: idle (waiting, listening for speech), hearing (the visitor is talking),
// thinking (waiting for the reply), speaking (Owyn's audio is playing). `intro` is before the first tap.

export type ConvState = 'intro' | 'idle' | 'hearing' | 'thinking' | 'speaking';

export type ConvEvent =
  | { type: 'start' }
  | { type: 'speechStart' }
  | { type: 'speechEnd'; sent: boolean }
  /** provisional end of speech (VAD energy drop): thinking at once; speechResume takes it back */
  | { type: 'speechPause' }
  | { type: 'speechResume' }
  | { type: 'textSent' }
  | { type: 'audioStart' }
  | { type: 'turnEnd' }
  | { type: 'playbackDone' }
  | { type: 'interrupt' }
  | { type: 'error' };

export function next(s: ConvState, e: ConvEvent): ConvState {
  if (s === 'intro') return e.type === 'start' ? 'idle' : s;
  switch (e.type) {
    case 'start':
      return s;
    case 'speechStart':
      return 'hearing';
    case 'speechEnd':
      // from thinking: the utterance had already paused provisionally
      return s === 'hearing' || s === 'thinking' ? (e.sent ? 'thinking' : 'idle') : s;
    case 'speechPause':
      return s === 'hearing' ? 'thinking' : s;
    case 'speechResume':
      return s === 'thinking' ? 'hearing' : s;
    case 'textSent':
      return 'thinking';
    case 'audioStart':
      return s === 'thinking' || s === 'idle' ? 'speaking' : s;
    case 'turnEnd':
      // a turn without audio (a voice command, empty transcript, error) ends here; with audio, playback ends it
      return s === 'thinking' ? 'idle' : s;
    case 'playbackDone':
      return s === 'speaking' ? 'idle' : s;
    case 'interrupt':
    case 'error':
      return s === 'thinking' || s === 'speaking' ? 'idle' : s;
  }
}

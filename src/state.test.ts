import { describe, expect, it } from 'vitest';
import { next, type ConvEvent, type ConvState } from './state';

const states: ConvState[] = ['intro', 'idle', 'hearing', 'thinking', 'speaking'];
// for each event, the state each of `states` goes to
const table: Array<[ConvEvent, ConvState[]]> = [
  [{ type: 'start' }, ['idle', 'idle', 'hearing', 'thinking', 'speaking']],
  [{ type: 'speechStart' }, ['intro', 'hearing', 'hearing', 'hearing', 'hearing']],
  [{ type: 'speechEnd', sent: true }, ['intro', 'idle', 'thinking', 'thinking', 'speaking']],
  [{ type: 'speechEnd', sent: false }, ['intro', 'idle', 'idle', 'idle', 'speaking']],
  [{ type: 'speechPause' }, ['intro', 'idle', 'thinking', 'thinking', 'speaking']],
  [{ type: 'speechResume' }, ['intro', 'idle', 'hearing', 'hearing', 'speaking']],
  [{ type: 'textSent' }, ['intro', 'thinking', 'thinking', 'thinking', 'thinking']],
  [{ type: 'audioStart' }, ['intro', 'speaking', 'hearing', 'speaking', 'speaking']],
  [{ type: 'turnEnd' }, ['intro', 'idle', 'hearing', 'idle', 'speaking']],
  [{ type: 'playbackDone' }, ['intro', 'idle', 'hearing', 'thinking', 'idle']],
  [{ type: 'interrupt' }, ['intro', 'idle', 'hearing', 'idle', 'idle']],
  [{ type: 'error' }, ['intro', 'idle', 'hearing', 'idle', 'idle']],
];

describe('conversation state', () => {
  it.each(table)('%o', (event, to) => {
    expect(states.map((s) => next(s, event))).toEqual(to);
  });
});

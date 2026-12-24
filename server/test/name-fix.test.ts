import { describe, expect, it } from 'vitest';
import { fixName } from '../src/engines/name-fix.ts';

describe('fixName', () => {
  it.each([
    ['Hey, Owen. How are you?', 'Hey Owyn. How are you?'],
    ['Hi, Arwin. Tell me about your plane.', 'Hi Owyn. Tell me about your plane.'],
    ['Hello, Alan. Where do you live?', 'Hello Owyn. Where do you live?'],
    ['Owen, what\'s up?', "Owyn, what's up?"],
    ['payout', 'Hey Owyn'],
    ['Payout, how are you?', 'Hey Owyn, how are you?'],
    ['Heyo.', 'Hey Owyn.'],
    ['Hey O win, what do you do?', 'Hey Owyn, what do you do?'],
  ])('%s', (input, out) => expect(fixName(input)).toEqual({ text: out, fixed: true }));

  it.each([
    'What is the payout on that?',
    'Owen Wilson is funny.',
    'Hello, how are you?',
    'Alan, my friend, says hi.',
    'Hey Owyn, how are you?',
    'I own a plane.',
    'Hi there.',
    'Hey Alan Turing was smart',
  ])('leaves %s', (input) => expect(fixName(input)).toEqual({ text: input, fixed: false }));
});

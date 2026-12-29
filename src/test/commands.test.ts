import { describe, expect, it } from 'vitest';
import { availableCommands, helpNote, matchIntent, type CommandContext } from '../../shared/command-registry';
import { matchScene } from '../../shared/scene-commands';
import { presetForRoom } from '../scenedebug/preset';
import { ROOMS } from '../scenedebug/rooms';
import { HATS, OUTFITS, WIGS } from '../wardrobe';

const web: CommandContext = { camera: true, vision: false, kiosk: false, eyeContact: true, scenes: true, mirror: true };

describe('voice command intents', () => {
  it.each([
    ['Turn on your camera.', 'camera_on'],
    ['Owyn, can you turn on the camera please?', 'camera_on'],
    ['Hey Owen, turn your webcam on', 'camera_on'],
    ['Look at me!', 'eye_contact'],
    ['Make eye contact', 'eye_contact'],
    ['Owyn, can you look me in the eyes?', 'eye_contact'],
    ['Can you see me?', 'camera_on'],
    ['So, switch on your camara', 'camera_on'],
    ['Turn off the camera', 'camera_off'],
    ['Okay, stop looking.', 'camera_off'],
    ['Will you stop looking at me now, thanks', 'camera_off'],
    ["Don't look at me", 'camera_off'],
    ['Copy me!', 'mirror_on'],
    ['Owyn, can you mirror me please?', 'mirror_on'],
    ['Copy my face', 'mirror_on'],
    ['Okay, stop copying.', 'mirror_off'],
    ['Stop copying me now', 'mirror_off'],
    ['What can you do?', 'help'],
    ['What commands do you know?', 'help'],
    ['Help', 'help'],
    ['What can I ask you to do?', 'help'],
  ])('%s -> %s', (said, intent) => expect(matchIntent(said, web)).toBe(intent));

  it.each([
    'Do you have a camera?',
    'Copy that.',
    'Can you copy me on the email?',
    'Do you mirror me?',
    'Never copy me.',
    "Don't copy me.",
    'My brother likes to copy me.',
    'Stop copying your homework.',
    'Mirror mirror on the wall.',
    'Tell me about mirrors.',
    'Copy my expression of thanks to your team.',
    'Is your camera on?',
    'What camera do you use?',
    'How do I turn on the camera on my phone?',
    'Can you turn on the camera on my phone?',
    'Tell me about the first time you turned on a camera.',
    'My mom says turn off the camera when I sing.',
    'Are you looking at me?',
    'Why do people make eye contact?',
    "Don't turn on your camera.",
    'Never stop looking.',
    'Stop cooking.',
    'Look at me, I am a rock star.',
    'Can you help me with my resume?',
    'What can you do with a saxophone?',
    'What did you do?',
    '',
  ])('an ordinary turn: %s', (said) => expect(matchIntent(said, web)).toBe(null));

  it('offers only what works on the device and deployment', () => {
    const ids = (ctx: Partial<CommandContext>) => availableCommands({ ...web, ...ctx }).map((c) => c.id);
    expect(ids({})).toEqual(['eye_contact', 'camera_on', 'camera_off', 'mirror_on', 'mirror_off', 'room', 'wear', 'drink', 'help', 'controls_show', 'controls_hide', 'interrupt']);
    expect(ids({ camera: false })).not.toContain('camera_on');
    expect(ids({ vision: true })).toContain('look');
    expect(ids({ reports: true })).toContain('report');
    expect(matchIntent('report a bug', { ...web, reports: true })).toBe(null); // its own steps: server/src/reports/spoken.ts
    expect(ids({ mirror: false })).not.toContain('mirror_on');
    expect(ids({ camera: false })).not.toContain('mirror_on');
    expect(ids({ kiosk: true })).not.toContain('camera_off');
    expect(matchIntent('turn on your camera', { ...web, camera: false })).toBe(null);
    expect(matchIntent('turn off the camera', { ...web, kiosk: true })).toBe(null);
    expect(helpNote(web)).toContain('"look at me" or "make eye contact"');
    expect(helpNote(web)).toContain('"turn on your camera" or "can you see me"');
    // no calibration (a kiosk not set to allow it): "look at me" only turns the camera on
    expect(matchIntent('look at me', { ...web, eyeContact: false })).toBe('camera_on');
    expect(matchIntent('make eye contact', { ...web, eyeContact: false })).toBe(null);
    expect(helpNote({ ...web, camera: false })).not.toContain('camera');
  });
});

describe('rooms and outfits by voice', () => {
  it.each([
    ['Take me to the hangar.', 'hangar'],
    ["Let's go to the study", 'study'],
    ['Go to the music studio', 'musicstudio'],
    ['Owyn, can you take us under the bridge please?', 'bridge'],
    ['Go under the bridge', 'bridge'],
    ['Under the bridge.', 'bridge'],
    ['Rembrandt', 'rembrandt'],
    ['Royal portrait', 'royal'],
    ['Can we go to the royal portrait?', 'royal'],
    ['Switch to the hangar', 'hangar'],
    ['Back to normal', 'default'],
    ['Go back to plain', 'plain'],
  ])('%s -> room %s', (said, room) => {
    expect(matchScene(said)?.change).toEqual({ room });
    expect(presetForRoom(room)).toBeTruthy();
  });

  it.each([
    ['Put on the suit', { outfit: 'suit' }],
    ['Can you wear the flight jacket?', { outfit: 'flight' }],
    ['Dress as a clown', { outfit: 'clown' }],
    ['Dress up like a clown', null],
    ['Put your sunglasses on', { glasses: 'aviator' }],
    ['Put on your sunglasses', { glasses: 'aviator' }],
    ['Put on the wig', { wig: 'white' }],
    ['Put on a beret', { hat: 'beret' }],
    ['Take off the hat', { hat: 'none' }],
    ['Take your sunglasses off', { glasses: 'none' }],
    ['Take off the wig', { wig: 'none' }],
    ['Lose the jacket', { outfit: 'tshirt' }],
  ])('%s', (said, wear) => expect(matchScene(said)?.change?.wear ?? null).toEqual(wear));

  it('takes off a tie only when he wears one', () => {
    expect(matchScene('take off the tie', 'suit')?.change).toEqual({ wear: { outfit: 'suit-open' } });
    expect(matchScene('take off the tie', 'flight')).toMatchObject({ id: 'wear', say: "I'm not wearing a tie." });
    expect(matchScene('take off the tie', 'flight')!.change).toBeUndefined();
  });

  it.each([
    'Have you been to a circus?',
    'Did you ever go to the circus?',
    'Have you flown out of that hangar?',
    'Tell me about Rembrandt.',
    'What did you study?',
    'I want to go to the hangar someday.',
    'Take me to the airport.',
    'How do you put on a suit?',
    "Don't take off your hat.",
    'Do you wear sunglasses when you fly?',
    'Take off.',
    'When did the plane take off?',
    'Go to the bridge of the song.',
    'Take me to your leader.',
    'Put on some music.',
    'The study was interesting.',
  ])('an ordinary turn: %s', (said) => expect(matchScene(said)).toBe(null));

  it('knows every room and every thing to wear in the catalogues', () => {
    for (const id of Object.keys(ROOMS)) {
      expect(matchScene(`take me to the ${id}`)?.change).toEqual({ room: id });
      expect(presetForRoom(id), id).toBeTruthy();
    }
    for (const id of Object.keys(OUTFITS)) expect(matchScene(`put on the ${id.replace('-', ' ')}`)?.change?.wear, id).toBeTruthy();
    for (const id of Object.keys(HATS)) if (id !== 'none') expect(matchScene(`put on the ${id.replace('-', ' ')}`)?.change?.wear, id).toEqual({ hat: id });
    for (const id of Object.keys(WIGS)) if (id !== 'none') expect(matchScene(`put on the ${id.replace('-', ' ')} wig`)?.change?.wear, id).toEqual({ wig: id });
  });
});

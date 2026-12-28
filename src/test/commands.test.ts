import { describe, expect, it } from 'vitest';
import { availableCommands, helpNote, matchIntent, type CommandContext } from '../../shared/command-registry';

const web: CommandContext = { camera: true, vision: false, kiosk: false, eyeContact: true };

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
    ['What can you do?', 'help'],
    ['What commands do you know?', 'help'],
    ['Help', 'help'],
    ['What can I ask you to do?', 'help'],
  ])('%s -> %s', (said, intent) => expect(matchIntent(said, web)).toBe(intent));

  it.each([
    'Do you have a camera?',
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
    expect(ids({})).toEqual(['eye_contact', 'camera_on', 'camera_off', 'help', 'controls_show', 'controls_hide', 'interrupt']);
    expect(ids({ camera: false })).not.toContain('camera_on');
    expect(ids({ vision: true })).toContain('look');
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

import { describe, expect, it } from 'vitest';
import { availableCommands, COMMANDS, helpGroups, matchIntent, spokenHelp, type CommandContext } from '../../shared/command-registry';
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
    expect(ids({ styles: true })).toContain('style');
    expect(ids({})).toEqual(['wear', 'next_outfit', 'hair', 'beard', 'paint', 'reset', 'room', 'wind', 'framing', 'drink', 'horn', 'face', 'mirror_on', 'mirror_off', 'eye_contact', 'camera_on', 'camera_off', 'help', 'controls_show', 'controls_hide', 'interrupt']);
    expect(ids({ camera: false })).not.toContain('camera_on');
    expect(ids({ vision: true })).toContain('look');
    expect(ids({ reports: true })).toContain('report');
    expect(matchIntent('report a bug', { ...web, reports: true })).toBe(null); // its own steps: server/src/reports/spoken.ts
    expect(ids({ mirror: false })).not.toContain('mirror_on');
    expect(ids({ camera: false })).not.toContain('mirror_on');
    expect(ids({ kiosk: true })).not.toContain('camera_off');
    expect(matchIntent('turn on your camera', { ...web, camera: false })).toBe(null);
    expect(matchIntent('turn off the camera', { ...web, kiosk: true })).toBe(null);
    // no calibration (a kiosk not set to allow it): "look at me" only turns the camera on
    expect(matchIntent('look at me', { ...web, eyeContact: false })).toBe('camera_on');
    expect(matchIntent('make eye contact', { ...web, eyeContact: false })).toBe(null);
    expect(spokenHelp({ ...web, camera: false })).not.toContain('camera');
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
    ['Back to the normal room', 'default'],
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
    expect(matchScene('take off the tie', { outfit: 'suit' })?.change).toEqual({ wear: { outfit: 'suit-open' } });
    expect(matchScene('take off the tie', { outfit: 'flight' })).toMatchObject({ id: 'wear', say: "I'm not wearing a tie." });
    expect(matchScene('take off the tie', { outfit: 'flight' })!.change).toBeUndefined();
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

describe('asking for help', () => {
  it.each([
    'Help', 'Help!', 'Help me', 'Owyn, help me please', 'Can you help me?', 'I need help', 'What can you do?', 'Hey Owen, what can you do for me?', 'So what else can you do?',
    'What commands can I ask you to do?', 'What commands can I ask you?', 'What can I say?', 'What can I say to you?', 'What can I ask you?', 'What can I ask you to do?',
    'Which voice commands do you know?', 'What commands can I give you?', 'What things can I ask you to do?', 'What can we tell you to do?', 'Commands', 'Show me the commands',
    'Show me what you can do', 'List your commands', 'How do I use this?',
  ])('%s', (said) => expect(matchIntent(said, web)).toBe('help'));

  it.each([
    'Can you help me with my resume?', 'Help me understand lift.', 'I need help with my math homework.', 'What can you do about climate change?', 'What can I say to my boss?',
    'What can I ask a flight instructor?', 'Commands are a kind of sentence.', 'What commands does a pilot give?', 'Please help my friend.', 'What did you say?',
    'What can you tell me about flying?', 'What can I do in Seattle?', 'What do you do?', 'So what do you do?', 'What else do you do?', 'How does this work?', 'What do you know?',
  ])('an ordinary turn: %s', (said) => expect(matchIntent(said, web)).toBe(null));

  it('says one short line per group, only of what works here, and lists the same commands', () => {
    const said = spokenHelp(web);
    for (const g of ['For my look', 'For the scenery', 'For party tricks', 'And for the site']) expect(said).toContain(g);
    expect(said).toContain('back to normal');
    expect(said.length).toBeLessThan(400);
    const kiosk = { ...web, kiosk: true, scenes: false, mirror: false };
    expect(spokenHelp(kiosk)).not.toMatch(/hangar|suit|horn|normal/);
    expect(helpGroups(availableCommands(kiosk)).map((g) => g.id)).toEqual(['site']);
    // every command has a group on the screen
    expect(helpGroups(COMMANDS).flatMap((g) => g.commands)).toHaveLength(COMMANDS.length);
  });

  it('never suggests a phrase that does nothing', () => {
    const every = { ...web, vision: true, reports: true, remember: true };
    const elsewhere = ['look', 'report', 'remember_me', 'forget_me', 'controls_show', 'controls_hide', 'interrupt'];
    for (const c of availableCommands(every).filter((x) => !elsewhere.includes(x.id)))
      for (const p of [...c.phrases.slice(0, 2), ...(c.spoken ? [c.spoken] : [])]) expect(matchIntent(p, every) ?? matchScene(p, { outfit: 'suit' })?.id, p).toBeTruthy();
  });
});

describe('looks and tricks by voice', () => {
  it.each([
    ['Next outfit', { wear: { outfit: 'casual' } }],
    ['Change your clothes', { wear: { outfit: 'casual' } }],
    ['Next room', { room: 'musicstudio' }],
    ['Change location', { room: 'musicstudio' }],
    ['Grow your hair', { hair: 1 }],
    ['Owyn, can you grow your hair out please?', { hair: 1 }],
    ['Get a haircut', { hair: -1 }],
    ['Trim your hair', { hair: -1 }],
    ['Grow your beard', { beard: 1 }],
    ['Trim your beard', { beard: -1 }],
    ['Shave your beard', { beard: -2 }],
    ['Lose the beard', { beard: -2 }],
    ['Reset your hair', { hair: 0 }],
    ['Reset my beard', { beard: 0 }],
    ['Reset everything', { reset: true }],
    ['Back to normal', { reset: true }],
    ['Turn on the joke horn', { honk: true }],
    ['Horn off', { honk: false }],
    ['Stop honking', { honk: false }],
    ['Honk your horn', { honk: 'now' }],
    ['Clown face', { paint: true }],
    ['Wash your face', { paint: false }],
    ['Turn on the fan', { wind: 'fan' }],
    ['Turn off the fan', { wind: 'off' }],
    ['Zoom out', { framing: 1 }],
    ['Come closer', { framing: -1 }],
    ['Stand up', { framing: 'full' }],
    ['Smile for me', { face: 'grin' }],
    ['Sunglasses on', { glasses: 'aviator' }],
    ['Glasses off', { glasses: 'none' }],
    ['Hat on', { hat: 'cap' }],
    ['No hat', { hat: 'none' }],
    ['Wig on', { wig: 'white' }],
    ['Wig off', { wig: 'none' }],
    ['Put your glasses on', { glasses: 'aviator' }],
    ['Take off the hat', { hat: 'none' }],
  ])('%s', (said, change) => {
    const got = matchScene(said)?.change;
    expect((change && ['glasses', 'hat', 'wig'].some((k) => k in change) ? got?.wear : got) ?? null).toEqual(change);
  });

  it.each([
    'Did you grow your beard for a bet?', 'Should I shave?', 'My beard is growing.', 'Surprise me with a story.', 'The horn of Africa', 'Turn on the light', 'No way.', 'No.', 'Come on.', 'Carry on', 'Back off', 'Do you smile a lot?', 'Reset my password',
  ])('an ordinary turn: %s', (said) => expect(matchScene(said)).toBe(null));

  it('goes round the outfits and rooms from where he is, and surprises with another', () => {
    expect(matchScene('next outfit', { outfit: 'clown' })?.change).toEqual({ wear: { outfit: 'tshirt' } });
    expect(matchScene('next room', { scene: 'circus' })?.change).toEqual({ room: 'musicstudio' });
    for (const r of [0, 0.5, 0.999999]) {
      const c = matchScene('surprise me', { outfit: 'suit' }, () => r)!;
      expect(c.change!.wear!.outfit).not.toBe('suit');
      expect(Object.keys(OUTFITS)).toContain(c.change!.wear!.outfit);
      expect(c.say).toContain('New look');
    }
  });

  it('stops at the limits, saying so, and steps from where it is', () => {
    expect(matchScene('grow your hair', { hair: 2 })?.change).toEqual({ hair: 3 });
    expect(matchScene('grow your hair', { hair: 4 })).toMatchObject({ say: "That's as long as it gets." });
    expect(matchScene('grow your hair', { hair: 4 })!.change).toBeUndefined();
    expect(matchScene('trim your hair', { hair: -3 })!.change).toBeUndefined();
    expect(matchScene('grow your beard', { beard: 3 })!.say).toContain('all the beard');
    expect(matchScene('trim your beard', { beard: -2 })!.say).toContain('stubble');
    expect(matchScene('shave', { beard: -2 })!.change).toBeUndefined();
  });
});

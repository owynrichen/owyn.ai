// The one list of client settings (owyn-cfg.12): every URL parameter the page understands, with its type, default,
// group, label and help. src/settings/store.ts resolves them (URL > saved on this device > default) and
// src/settings/menu.ts renders the Settings menu from it. docs/architecture/settings.md is generated from this file
// (npx tsx scripts/settings-doc.ts).

import hdris from '../../config/hdris.json';
import { POSE_NAME } from '../pose';
import { CLIP_NAME } from '../clips-name';
import { HAIR_LOOK, type HairLook } from '../hairlook';
import { DEFAULT_MODEL, MODEL_NAME } from '../../shared/models';
import { STYLE_IDS, STYLES } from '../../shared/styles';
import { CATALOGUE, type Slot } from '../wardrobe';

export type GroupId = 'voice' | 'view' | 'lipsync' | 'fillers' | 'camera' | 'appearance' | 'hair' | 'debug' | 'kiosk';

export const GROUPS: ReadonlyArray<{ id: GroupId; label: string }> = [
  { id: 'voice', label: 'Conversation and voice' },
  { id: 'view', label: 'View' },
  { id: 'lipsync', label: 'Lip-sync' },
  { id: 'fillers', label: 'Fillers' },
  { id: 'camera', label: 'Camera and greeting' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'hair', label: 'Hair and beard' },
  { id: 'debug', label: 'Debug' },
  { id: 'kiosk', label: 'Kiosk' },
];

type Base = {
  key: string;
  /** URL names; the first is written by "copy URL" */
  url: readonly string[];
  group: GroupId;
  label: string;
  help: string;
  /** 'live': applied as soon as it changes; 'reload': on the next page load */
  apply: 'live' | 'reload';
  /** shown to every visitor; otherwise only with ?debug=1 or the panel's "Advanced" switch */
  public?: boolean;
  /** only takes effect with ?debug=1 or Advanced on (URL and saved values alike) */
  debugOnly?: boolean;
  /** only in dev builds (import.meta.env.DEV) */
  devOnly?: boolean;
  /** lasts for this page view only, never saved */
  session?: boolean;
  /** in the menu only while this switch is on */
  needs?: string;
};

/** `null` default = "auto": the module's own default, or the server's (/api/config) where it has one. */
export type BoolDef = Base & { type: 'bool'; default: boolean | null };
export type NumberDef = Base & { type: 'number'; default: number | null; min: number; max: number; step: number; unit?: string; aliases?: Record<string, number>; /** 'compass': a top-view direction dial beside the slider (degrees, 0 = from the viewer) */ widget?: 'compass' };
export type EnumDef = Base & { type: 'enum'; default: string | null; options: ReadonlyArray<{ value: string; label: string }>; aliases?: Record<string, string> };
/** `choices`: the menu shows a select filled at runtime (e.g. 'models': GET /api/models) instead of a text box. */
export type StringDef = Base & { type: 'string'; default: string | null; pattern?: RegExp; maxLength?: number; choices?: 'models' };
export type SettingDef = BoolDef | NumberDef | EnumDef | StringDef;
export type SettingValue = boolean | number | string | null;

const ms = (key: string, url: string, group: GroupId, label: string, help: string, min: number, max: number, step = 10, extra: Partial<NumberDef> = {}): NumberDef => ({
  key, url: [url], group, label, help, type: 'number', default: null, min, max, step, unit: 'ms', apply: 'live', ...extra,
});
const feature = (key: string, label: string): BoolDef => ({
  key, url: [key], group: 'appearance', type: 'bool', default: null, label: `Feature: ${label}`, help: 'Auto: the quality tier decides. A/B switch for one shading feature.', apply: 'reload', debugOnly: true,
});
const lip = (key: string, url: string, label: string, help: string, min: number, max: number, step: number, unit?: string): NumberDef => ({
  key, url: [url], group: 'lipsync', type: 'number', default: null, min, max, step, unit, label, help: `${help} Auto: the server's LIP_* value.`, apply: 'live', debugOnly: true,
});

const look = (key: keyof HairLook, label: string, help: string, min: number, max: number, step: number, unit?: string): NumberDef => ({
  key, url: [key.toLowerCase()], group: 'hair', type: 'number', default: HAIR_LOOK[key], min, max, step, unit, label, help, apply: 'live',
});

const overlay = (key: string, label: string, help: string): NumberDef => ({
  key, url: [key], group: 'view', type: 'number', default: null, min: 0, max: 1, step: 0.05, label, help: `${help} 0 is off. Auto: the outfit's or room's own.`, apply: 'live', public: true,
});

const worn = (key: Slot, label: string, help: string): EnumDef => ({
  key, url: [key], group: 'view', type: 'enum', default: null, label, help: `${help} Auto: the room's own.`, apply: 'live', public: true,
  options: Object.entries(CATALOGUE[key]).map(([value, c]) => ({ value, label: c.label })),
});

export const SETTINGS: readonly SettingDef[] = [
  // conversation and voice
  { key: 'mode', url: ['mic'], group: 'voice', type: 'enum', default: 'handsfree', options: [{ value: 'handsfree', label: 'Hands-free' }, { value: 'ptt', label: 'Push to talk' }, { value: 'off', label: 'Off (type instead)' }], label: 'Microphone', help: 'How you talk to Owyn.', apply: 'live', public: true },
  { key: 'captions', url: ['captions'], group: 'voice', type: 'bool', default: false, label: 'Captions', help: 'Show what you said and what Owyn answers.', apply: 'live', public: true },
  { key: 'volume', url: ['volume'], group: 'voice', type: 'number', default: 1, min: 0, max: 1, step: 0.05, label: 'Volume', help: "Owyn's voice volume.", apply: 'live', public: true },
  { key: 'drunk', url: ['drunk'], group: 'voice', type: 'bool', default: false, label: 'Drunk mode', help: 'He plays it tipsy: slurred speech, a looser manner, a sway and heavy eyelids. Also "have a drink" (it wears off after a few minutes) and "sober up".', apply: 'live', public: true },
  { key: 'honk', url: ['honk'], group: 'voice', type: 'bool', default: null, label: 'Clown horn', help: 'A honk now and then after one of his jokes. Auto: with the clown outfit.', apply: 'live', public: true },
  { key: 'honkvolume', url: ['honkvolume'], group: 'voice', type: 'number', default: 0.5, min: 0, max: 1, step: 0.05, label: 'Horn volume', help: 'How loud the clown horn is, under the overall volume. 0 is off.', apply: 'live', public: true },
  { key: 'vad', url: ['vad'], group: 'voice', type: 'enum', default: null, options: [{ value: 'silero', label: 'Neural (Silero)' }, { value: 'energy', label: 'Energy' }], label: 'Speech detector', help: 'Auto: neural unless the server says VAD_NEURAL=0 or on the low tier.', apply: 'live' },
  ms('hangover', 'hangover', 'voice', 'Hangover', 'Silence before your turn ends. Auto: the server value.', 100, 3000),
  ms('extend', 'extend', 'voice', 'Hangover extension', 'Extra wait after a trailing-off phrase.', 0, 3000),
  ms('pause', 'pause', 'voice', 'Pause reaction', 'Silence before the provisional "heard you" reaction.', 40, 1000),
  { key: 'vadprob', url: ['vadprob'], group: 'voice', type: 'number', default: null, min: 0.05, max: 0.99, step: 0.01, label: 'Speech probability', help: 'Neural VAD threshold for speech.', apply: 'live' },
  { key: 'bargeprob', url: ['bargeprob'], group: 'voice', type: 'number', default: null, min: 0.05, max: 0.99, step: 0.01, label: 'Barge-in probability', help: 'Neural VAD threshold for interrupting Owyn.', apply: 'live' },
  ms('bargems', 'bargems', 'voice', 'Barge-in time', 'Speech needed while Owyn talks before he stops.', 0, 2000),
  ms('lead', 'lead', 'voice', 'Player lead', 'Audio buffered before playback starts.', 0, 1000),

  // view
  { key: 'styles', url: ['styles'], group: 'view', type: 'bool', default: false, label: 'Style shaders', help: 'The feature switch for styles (the painted and filmed looks): off, there are none, by room, voice, menu or URL. On: ?styles=1.', apply: 'reload' },
  { key: 'style', url: ['style'], group: 'view', type: 'enum', default: null, options: [{ value: 'off', label: 'Off' }, ...STYLE_IDS.map((value) => ({ value, label: STYLES[value]!.label }))], label: 'Style', help: 'A painted or filmed look over the whole picture. Auto: the room\'s own (brushwork in the Rembrandt corner, old master in the royal portrait). Also "paint me like Rembrandt", "old master style", "normal style".', apply: 'live', public: true, needs: 'styles' },
  { key: 'stylestrength', url: ['stylestrength'], group: 'view', type: 'number', default: null, min: 0, max: 1, step: 0.05, label: 'Style strength', help: 'How much of the style is mixed over the picture. Auto: 1.', apply: 'live', public: true, needs: 'styles' },
  { key: 'oilbrush', url: ['oilbrush'], group: 'view', type: 'number', default: null, min: 0, max: 1, step: 0.05, label: 'Painted styles: brush strokes', help: 'The strokes of the painted styles: 0 smooth, 1 broad and visible. Auto: the style\'s own (brushwork 1, old master 0).', apply: 'live', public: true, needs: 'styles' },
  { key: 'styleguard', url: ['styleguard'], group: 'view', type: 'bool', default: true, label: 'Style frame guard', help: 'Gives a style up, a step at a time, where frames take too long. Off for measuring and screenshots.', apply: 'live', debugOnly: true, needs: 'styles' },
  { key: 'orbit', url: ['orbit'], group: 'view', type: 'bool', default: false, label: 'Orbit', help: 'Drag to turn the head under fixed lights; wheel or +/- to zoom, arrows to turn, 0 or double-click to reset.', apply: 'live', public: true },
  { key: 'spin', url: ['spin'], group: 'view', type: 'number', default: 0, min: -180, max: 180, step: 1, unit: '°/s', label: 'Spin', help: 'Turns the head on its own. 0 is off.', apply: 'live', public: true },
  { key: 'head', url: ['head'], group: 'view', type: 'string', default: DEFAULT_MODEL, pattern: MODEL_NAME, choices: 'models', label: 'Head model', help: 'Which head to show (/models/NAME.glb), from the models this server lists.', apply: 'live', public: true },
  { key: 'body', url: ['body'], group: 'view', type: 'bool', default: true, label: 'Upper body', help: 'Neck, shoulders and clothes under the head, in every scene. Off (?body=0) shows the head alone, and no outfit.', apply: 'reload' },
  { key: 'framing', url: ['framing'], group: 'view', type: 'enum', default: null, options: [{ value: 'bust', label: 'Head and shoulders' }, { value: 'waist', label: 'To the waist, with his hands' }, { value: 'knees', label: 'To the knees' }, { value: 'full', label: 'Head to foot' }, { value: 'life', label: 'Life size on this screen' }], label: 'Framing', help: 'How much of him is in the picture. Wider than head and shoulders he talks with his hands. Auto: head and shoulders.', apply: 'live', public: true },
  { key: 'pose', url: ['pose'], group: 'view', type: 'string', default: null, pattern: POSE_NAME, label: 'Pose', help: 'How he stands or sits, when the framing shows him: a name in config/poses.json, or off. Auto: the scene\'s own.', apply: 'live' },
  { key: 'clip', url: ['clip'], group: 'view', type: 'string', default: null, pattern: CLIP_NAME, label: 'Animation clip', help: 'A clip played under his gestures in place of the scene clips: a file in /anims (idle-subtle, idle-talking, or a .fbx you put there). Auto: those of the scene.', apply: 'live' },
  { key: 'cloth', url: ['cloth'], group: 'view', type: 'bool', default: true, label: 'Cloth', help: 'The loose parts of his clothes (hems, coat skirts, scarf ends) hang, swing and take the wind, and stay off his legs and seat. Wider than head and shoulders; not on the low tier. Turns itself off where frames take too long.', apply: 'live' },
  worn('outfit', 'Outfit', 'What he wears; anything but the T-shirt puts the upper body in.'),
  worn('hat', 'Hat', 'A hat or headset; the hair under it is not drawn.'),
  worn('glasses', 'Glasses', 'Sunglasses that reflect the room.'),
  worn('wig', 'Wig', 'A period or clown wig instead of his own hair.'),
  overlay('facepaint', 'Face paint', "A clown's greasepaint."),
  overlay('paintbeard', 'Paint on the beard', "The face paint taken onto the beard's tips, so less of it shows dark over the paint. Shows below half face paint; from half up the beard is off."),
  overlay('rednose', 'Red nose', "A clown's nose; higher is bigger."),
  overlay('soot', 'Soot and grime', 'Dirt on his face and neck.'),
  overlay('sweat', 'Sweat', 'A sweaty, oily shine.'),
  overlay('greasyhair', 'Greasy hair', 'Matted, darker hair and beard.'),
  overlay('clothesgrime', 'Dirty clothes', 'Grime on what he wears.'),
  { key: 'parallax', url: ['parallax'], group: 'view', type: 'bool', default: true, label: 'Room parallax', help: 'In a room scene the view drifts a little (and toward the pointer), so the room has depth. Off with reduced motion.', apply: 'live', public: true },
  { key: 'roomlight', url: ['roomlight'], group: 'view', type: 'number', default: null, min: 0.2, max: 1.5, step: 0.05, label: 'Room brightness', help: 'How bright the room behind him is (not the light on his face). Auto: 1.', apply: 'live', public: true },
  { key: 'wind', url: ['wind'], group: 'view', type: 'enum', default: 'off', options: [{ value: 'off', label: 'Off' }, { value: 'breeze', label: 'Idle breeze' }, { value: 'fan', label: 'Fan (steady, from the front)' }, { value: 'custom', label: 'Custom (the sliders below)' }], label: 'Wind', help: 'Stirs the hair. Off with reduced motion. Strength, direction and gusts below override the preset; moving one while Off switches to Custom.', apply: 'live', public: true },
  { key: 'windstrength', url: ['windstrength'], group: 'view', type: 'number', default: null, min: 0, max: 1.5, step: 0.05, label: 'Wind strength', help: '1 = 8 mm at the longest scalp tips. Auto: the preset (breeze 0.3, fan 0.7, custom 0.5).', apply: 'live', public: true },
  { key: 'winddir', url: ['winddir'], group: 'view', type: 'number', default: null, min: -180, max: 180, step: 5, unit: '°', widget: 'compass', label: 'Wind from', help: '0 = from the front (the viewer), 90 = from his left (your right). Click the dial to aim it. Auto: the preset (breeze 35, fan 0, custom 0).', apply: 'live', public: true },
  { key: 'windgust', url: ['windgust'], group: 'view', type: 'number', default: null, min: 0, max: 1, step: 0.05, label: 'Gustiness', help: '0 = steady, 1 = strong gusts and lulls. Auto: the preset (breeze 0.7, fan 0.1, custom 0.4).', apply: 'live', public: true },
  { key: 'windviz', url: ['windviz', 'showwind'], group: 'view', type: 'bool', default: null, label: 'Show wind', help: 'Draws a fan upwind of the head, streamlines and a strength/direction/gust readout. Auto: on with the debug overlay.', apply: 'live', public: true },

  // lip-sync
  { key: 'expressions', url: ['expressions'], group: 'lipsync', type: 'bool', default: true, label: 'Automatic expressions', help: 'Automatic expression-library reactions; debug expression controls work either way.', apply: 'live' },
  { key: 'liveliness', url: ['liveliness'], group: 'lipsync', type: 'enum', default: 'normal', options: [{ value: 'calm', label: 'Calm' }, { value: 'normal', label: 'Normal' }, { value: 'lively', label: 'Lively' }], label: 'Liveliness', help: 'How strongly and how often his face reacts. Calm: smaller, half as often, no grin. Not remembered between visits.', apply: 'live', public: true, session: true },
  { key: 'lipProfile', url: ['lipProfile'], group: 'lipsync', type: 'enum', default: null, options: [{ value: 'owyn', label: 'Owyn (flowing)' }, { value: 'owyn-3', label: 'Owyn, before the corners' }, { value: 'owyn-2', label: 'Owyn, before the arched lips' }, { value: 'owyn-1', label: 'Owyn, first fit' }, { value: 'generic', label: 'Generic' }], label: 'Way of speaking', help: "Whose mouth: fitted to how Owyn's own moves, the fit before that, the same without the lip arch and drop, the first fit (same shapes, held and snapped between), or the generic table (A/B). Auto: the server's LIP_PROFILE, else Owyn.", apply: 'live', debugOnly: true },
  lip('lipAhead', 'lipAhead', 'Anticipation', 'How early the mouth moves before the sound.', 0, 300, 5, 'ms'),
  lip('lipAttack', 'lipAttack', 'Attack', 'Time to reach a viseme.', 0, 500, 5, 'ms'),
  lip('lipRelease', 'lipRelease', 'Release', 'Time to leave a viseme.', 0, 500, 5, 'ms'),
  lip('lipJaw', 'lipJaw', 'Jaw', 'How far the jaw opens (1 = normal).', 0, 2, 0.05),
  lip('lipLips', 'lipLips', 'Lips', 'How strongly the lips shape (1 = normal).', 0, 2, 0.05),
  lip('lipAsym', 'lipAsym', 'Asymmetry', 'Left/right imbalance of the lips (0 = symmetric).', 0, 0.3, 0.01),
  lip('lipVary', 'lipVary', 'Variation', 'How much the same sound differs each time.', 0, 0.3, 0.01),
  lip('lipEnv', 'lipEnv', 'Loudness envelope', 'How much loudness opens the mouth.', 0, 1, 0.01),
  lip('lipGain', 'lipGain', 'Gain', 'Overall mouth opening.', 0, 3, 0.05),
  lip('lipSmooth', 'lipSmooth', 'Smoothing', 'Morph smoothing.', 0, 200, 5, 'ms'),
  lip('lipRefine', 'lipRefine', 'Onset refinement', "How far a phoneme's start may move to meet the audio (0 = off).", 0, 150, 5, 'ms'),
  lip('lipProsody', 'lipProsody', 'Emphasis', 'Brow pulses and small nods on stressed syllables (0 = off).', 0, 2, 0.05),
  lip('lipLatency', 'lipLatency', 'Latency', 'Extra audio latency compensation.', -200, 300, 5, 'ms'),

  // fillers
  { key: 'fillers', url: ['fillers'], group: 'fillers', type: 'number', default: null, min: 0, max: 5000, step: 50, unit: 'ms', aliases: { off: 0 }, label: 'Short filler after', help: '"Hmm"-style clip if the reply is late, from the end of speech. 0 turns fillers off. Auto: the server value.', apply: 'live' },
  ms('fillerHint', 'fillerhint', 'fillers', 'Short filler (slow reply)', 'Same, once the server says the reply is slow.', 0, 5000, 50),
  ms('fillerLong', 'fillerlong', 'fillers', 'Long filler after', '"Give me a second" clip.', 0, 8000, 50),

  // camera and attract
  { key: 'camera', url: ['camera'], group: 'camera', type: 'bool', default: false, label: 'Camera on at load', help: 'Starts the camera without the panel toggle (the installation). Visitors use the "Camera" switch above.', apply: 'reload' },
  { key: 'mirror', url: ['mirror'], group: 'camera', type: 'bool', default: false, label: 'Mirror me', help: 'He copies your expression and head movement, worked out on this device; nothing is sent or stored. Turns the camera on. Also by voice: "copy me", "stop copying". Not remembered between visits.', apply: 'live', public: true, session: true },
  { key: 'camfov', url: ['camfov'], group: 'camera', type: 'number', default: null, min: 20, max: 150, step: 1, unit: '°', label: 'Camera field of view', help: 'Horizontal FOV of the webcam (60).', apply: 'live' },
  { key: 'camx', url: ['camx'], group: 'camera', type: 'number', default: null, min: -2, max: 2, step: 0.005, unit: 'm', label: 'Camera x', help: 'Position from the screen centre, + right. Overrides the calibration.', apply: 'live' },
  { key: 'camy', url: ['camy'], group: 'camera', type: 'number', default: null, min: -2, max: 2, step: 0.005, unit: 'm', label: 'Camera y', help: '+ up (0.12). Overrides the calibration.', apply: 'live' },
  { key: 'camz', url: ['camz'], group: 'camera', type: 'number', default: null, min: -2, max: 2, step: 0.005, unit: 'm', label: 'Camera z', help: '+ toward the viewer (0).', apply: 'live' },
  { key: 'camflip', url: ['camflip'], group: 'camera', type: 'bool', default: true, label: 'Mirror camera image', help: 'Off if the camera image is already mirrored.', apply: 'live' },
  { key: 'camface', url: ['camface'], group: 'camera', type: 'number', default: null, min: 0.08, max: 0.3, step: 0.005, unit: 'm', label: 'Face width', help: 'Average face width, for distance (0.16).', apply: 'live' },
  { key: 'camscale', url: ['camscale'], group: 'camera', type: 'number', default: null, min: 0.1, max: 10, step: 0.1, label: 'Metres to head units', help: '(1)', apply: 'reload' },
  { key: 'camfps', url: ['camfps'], group: 'camera', type: 'number', default: null, min: 1, max: 30, step: 1, unit: 'fps', label: 'Detection rate', help: 'Ceiling (12).', apply: 'reload' },
  { key: 'camscreencm', url: ['camscreencm'], group: 'camera', type: 'number', default: null, min: 5, max: 1000, step: 0.5, unit: 'cm', label: 'Screen width', help: 'Visible screen width, for gaze geometry.', apply: 'reload' },
  { key: 'camdpi', url: ['camdpi'], group: 'camera', type: 'number', default: null, min: 30, max: 1000, step: 1, unit: 'dpi', label: 'Screen DPI', help: 'Physical pixels per inch (if no screen width).', apply: 'reload' },
  { key: 'camenv', url: ['camenv'], group: 'camera', type: 'enum', default: null, options: [{ value: '1', label: 'On (also low tier)' }, { value: '0', label: 'Off' }], label: 'Camera-lit environment', help: 'Auto: on with the camera, except on the low tier.', apply: 'reload' },
  { key: 'camenvk', url: ['camenvk'], group: 'camera', type: 'number', default: null, min: 0, max: 1, step: 0.05, label: 'Camera light strength', help: '(0.75)', apply: 'reload' },
  { key: 'cammouth', url: ['cammouth'], group: 'camera', type: 'number', default: null, min: 0, max: 15, step: 1, unit: '/s', aliases: { off: 0 }, label: 'Who is speaking: mouth samples', help: 'With 2+ people, how often mouth movement is measured on this device to find who is talking (8). 0: the closest face is assumed.', apply: 'live' },
  ms('spkswitch', 'spkswitch', 'camera', 'Speaker switch', 'How long a new speaker must lead before Owyn looks at them (250).', 0, 2000),
  { key: 'attnphrase', url: ['attnphrase'], group: 'camera', type: 'number', default: null, min: 0.5, max: 15, step: 0.1, unit: 's', label: 'Group: time per person', help: 'While Owyn talks to a group, how long he looks at one person before moving on (2.8).', apply: 'live' },
  { key: 'attnquiet', url: ['attnquiet'], group: 'camera', type: 'number', default: null, min: 0, max: 1, step: 0.05, label: 'Group: glance at quiet people', help: 'Chance a hand-over is a short glance at someone who has not spoken (0.25).', apply: 'live' },
  { key: 'attnyaw', url: ['attnyaw'], group: 'camera', type: 'number', default: null, min: 0.1, max: 1, step: 0.05, label: 'Turned away above', help: 'Head turn (0 facing, 1 profile) beyond which Owyn does not look at someone (0.5).', apply: 'live' },
  { key: 'vision', url: ['vision'], group: 'camera', type: 'bool', default: true, label: 'Let Owyn look (pictures)', help: '"What do you see?" and the Show Owyn button: one picture, every face covered on this device, sent only when you approve it. The camera debug window previews what would be sent. Needs a server with VISION=on; not for the kiosk.', apply: 'reload' },
  { key: 'attract', url: ['attract'], group: 'camera', type: 'bool', default: false, label: 'Greet people (attract) at load', help: 'Greets people who walk up while the camera is on. With "Camera on at load" it is the kiosk.', apply: 'live' },
  { key: 'attractdwell', url: ['attractdwell'], group: 'camera', type: 'number', default: null, min: 0.2, max: 10, step: 0.1, unit: 's', label: 'Greet after', help: 'How long someone must approach.', apply: 'live' },
  { key: 'attractcool', url: ['attractcool'], group: 'camera', type: 'number', default: null, min: 0, max: 3600, step: 5, unit: 's', label: 'Greeting cooldown', help: 'Between any two greetings.', apply: 'live' },
  { key: 'attracttrackcool', url: ['attracttrackcool'], group: 'camera', type: 'number', default: null, min: 0, max: 3600, step: 5, unit: 's', label: 'Per-person cooldown', help: 'Before greeting the same person again.', apply: 'live' },
  { key: 'attractleave', url: ['attractleave'], group: 'camera', type: 'number', default: null, min: 0.5, max: 120, step: 0.5, unit: 's', label: 'Gone after', help: 'Nobody seen for this long = left.', apply: 'live' },
  { key: 'attractminw', url: ['attractminw'], group: 'camera', type: 'number', default: null, min: 0.01, max: 1, step: 0.01, label: 'Band: min face width', help: 'Distance band as face box width.', apply: 'live' },
  { key: 'attractmaxw', url: ['attractmaxw'], group: 'camera', type: 'number', default: null, min: 0.01, max: 1, step: 0.01, label: 'Band: max face width', help: 'Distance band as face box width.', apply: 'live' },
  { key: 'attractwait', url: ['attractwait'], group: 'camera', type: 'number', default: null, min: 2, max: 120, step: 1, unit: 's', label: 'Hand-off wait', help: 'Wait after a greeting before the nudge / giving up.', apply: 'live' },
  { key: 'attractnudge', url: ['attractnudge'], group: 'camera', type: 'bool', default: true, label: 'Nudge', help: 'A second prompt if nobody answers.', apply: 'live' },

  // appearance
  { key: 'motion', url: ['motion'], group: 'appearance', type: 'enum', default: null, options: [{ value: 'reduce', label: 'Reduced' }, { value: 'full', label: 'Full' }], label: 'Motion', help: "Auto: your device's reduced-motion setting. Reduced keeps the hair still and skips fades.", apply: 'live', public: true },
  { key: 'tier', url: ['tier'], group: 'appearance', type: 'enum', default: 'auto', options: [{ value: 'auto', label: 'Auto' }, { value: 'high', label: 'High' }, { value: 'mid', label: 'Medium' }, { value: 'low', label: 'Low (battery saver)' }], label: 'Quality', help: 'Auto adapts to the frame rate.', apply: 'reload', public: true },
  { key: 'pacing', url: ['pacing'], group: 'appearance', type: 'bool', default: true, label: 'Steady frame rate', help: 'Where the device can\'t draw at every refresh of the screen, he is drawn at every second or third one, evenly. Off: as often as it manages, which stutters.', apply: 'reload' },
  { key: 'renderer', url: ['renderer'], group: 'appearance', type: 'enum', default: 'webgpu', options: [{ value: 'webgpu', label: 'WebGPU' }, { value: 'webgl', label: 'WebGL' }], label: 'Renderer', help: 'What draws him. A browser without WebGPU, or where it fails, uses WebGL.', apply: 'reload' },
  { key: 'skin', url: ['skin'], group: 'appearance', type: 'enum', default: 'v2', options: [{ value: 'v2', label: 'v2' }, { value: 'v1', label: 'v1 (old look)' }], label: 'Shading model', help: 'v1 is the pre-2026-12 look for A/B.', apply: 'reload' },
  { key: 'blink', url: ['blink'], group: 'appearance', type: 'enum', default: 'quick', options: [{ value: 'quick', label: 'Quick (160 ms)' }, { value: 'his', label: 'As measured on him (290 ms)' }], label: 'Blinks', help: 'How long a blink takes, for A/B until Owyn picks one.', apply: 'reload' },
  { key: 'clay', url: ['clay'], group: 'appearance', type: 'enum', default: 'off', options: [{ value: 'off', label: 'Off' }, { value: 'on', label: 'Everything' }, { value: 'skin', label: 'Skin only' }], aliases: { '': 'on', '1': 'on', '0': 'off' }, label: 'Clay', help: 'Untextured head, for screenshots (privacy).', apply: 'reload' },
  { key: 'tone', url: ['tone'], group: 'appearance', type: 'enum', default: null, options: [{ value: 'agx', label: 'AgX' }, { value: 'aces', label: 'ACES' }, { value: 'neutral', label: 'Neutral' }], label: 'Tone mapping', help: 'Auto: the shading model default.', apply: 'reload', debugOnly: true },
  feature('sss', 'subsurface'),
  feature('wrinkle', 'expression wrinkles'),
  feature('detail', 'detail normals'),
  feature('ao', 'ambient occlusion'),
  feature('dual', 'dual specular'),
  feature('trans', 'translucency'),
  feature('shadow', 'shadows'),
  feature('eyeocc', 'eye occlusion'),
  feature('eyeedge', 'eye edge'),
  feature('tear', 'tear line'),
  feature('hairsoft', 'soft hair'),

  // hair and beard (src/hairlook.ts)
  look('beardLength', 'Beard length', 'All of the beard and moustache. 1 = 8.5 mm at its fullest; past 0.65 it also gets fuller.', 0.2, 1.8, 0.05),
  look('beardDensity', 'Beard thickness', 'Share of the hairs that show; above 1 the hairs get thicker.', 0.1, 1.5, 0.05),
  look('beardCheekLine', 'Cheek line', 'How far the upper edge of the beard sits below the painted one.', 0, 25, 1, 'mm'),
  look('beardNeckline', 'Neckline', 'How far back from the jawline the hair on the neck is kept; less = trimmed higher.', 0, 60, 1, 'mm'),
  look('moustacheReach', 'Moustache reach to the lip', 'The lower moustache hairs hang this much further down, toward the lip.', 0, 6, 0.5, 'mm'),
  look('beardPatchSize', 'Bare spots under the lip: size', 'Radius of the two spots where nothing grows. 0 = none.', 0, 9, 0.5, 'mm'),
  look('beardPatchSpread', 'Bare spots: from the middle', 'Each spot, from the middle of the chin.', 4, 25, 0.5, 'mm'),
  look('beardPatchHeight', 'Bare spots: height', 'Below the eyes; the lips meet near -67, the chin tip is near -110.', -105, -72, 1, 'mm'),
  look('beardMoustache', 'Moustache length', 'Times the beard length. It never grows past the line above the lip.', 0.3, 1.5, 0.05),
  look('beardChin', 'Chin length', 'Times the beard length.', 0.3, 2, 0.05),
  look('beardCheeks', 'Cheek and sideburn length', 'Times the beard length.', 0.3, 2, 0.05),
  look('beardNeck', 'Neck length', 'Under the jaw, times the beard length.', 0.3, 2, 0.05),
  look('hairLength', 'Hair length', 'Head hair. 1 = as modelled (about 2.5 cm on top); past 3.5 it grows long strands: 6 = 15 cm, 16 = 40 cm (curly, to the shoulders).', 0.5, 16, 0.05),
  look('hairTop', 'Hair length: top', 'Times the hair length, on top and over the forehead.', 0.25, 4, 0.05),
  look('hairSides', 'Hair length: sides', 'Times the hair length, at the sides.', 0.25, 4, 0.05),
  look('hairBack', 'Hair length: back and nape', 'Times the hair length, at the back and nape.', 0.25, 4, 0.05),
  look('curlOnset', 'Curls start at', 'Strand length where the hair starts to wave. Long hair only.', 1, 25, 0.5, 'cm'),
  look('curlFull', 'Fully curled at', 'Strand length from which it curls fully.', 2, 35, 0.5, 'cm'),
  look('curlSize', 'Curl width', 'Across one coil; smaller = tighter.', 4, 40, 1, 'mm'),
  look('curlPitch', 'Curl spacing', 'Length of hair per turn; smaller = tighter.', 10, 70, 1, 'mm'),
  look('curlClump', 'Curl clumping', 'How strongly neighbouring hairs gather into the same lock.', 0, 1, 0.05),
  look('curlPoof', 'Volume', 'How far long, curly hair stands off the head.', 0, 2.5, 0.05),
  look('curlFrizz', 'Frizz', 'Stray waves and flyaways.', 0, 1.5, 0.05),
  look('curlNape', 'Curl at sides and nape', 'Times the curl on top.', 0, 2, 0.05),
  look('hairDark', 'Hair darkness', 'Pigment. 1 = measured, higher = darker.', 0.1, 4, 0.05),
  look('hairWarm', 'Hair warmth', '0 = ash, 1 = measured, higher = more golden.', 0, 1.6, 0.05),
  look('hairTips', 'Hair tips', 'Tips lighter (+) or darker (-) than the roots.', -0.8, 0.8, 0.05),
  look('hairVary', 'Hair variation', 'Brightness differences from strand to strand.', 0, 2, 0.05),
  look('beardDark', 'Beard darkness', 'Pigment. 1 = measured, higher = darker.', 0.1, 4, 0.05),
  look('beardWarm', 'Beard warmth', '0 = ash, 1 = measured, higher = redder.', 0, 1.6, 0.05),
  look('beardTips', 'Beard tips', 'Tips lighter (+) or darker (-) than the roots.', -0.8, 0.8, 0.05),
  look('beardVary', 'Beard variation', 'Brightness differences from hair to hair.', 0, 2, 0.05),
  look('grey', 'Grey', 'How grey the middle of a grey patch is. 0 = no grey anywhere.', 0, 1, 0.05),
  look('greyTone', 'Grey lightness', '1 = light grey, higher = whiter.', 0.3, 1.6, 0.05),
  look('greySize', 'Grey patch size', '1 = measured (about 25 mm across).', 0.3, 3, 0.05),
  look('greySpeckle', 'Grey speckle', '0 = every hair in a patch equally grey, 1 = salt and pepper.', 0, 1, 0.05),
  look('greySpread', 'Chin patches: distance apart', 'From the middle of the chin to each patch.', 0, 50, 1, 'mm'),
  look('greyHeight', 'Chin patches: height', 'Below the eyes; the tip of the chin is near -100.', -115, -65, 1, 'mm'),
  look('greyChin', 'Grey at the chin corners', 'Strength of this pair of patches.', 0, 1, 0.05),
  look('greyMoustache', 'Grey in the moustache', 'Strength of this pair of patches.', 0, 1, 0.05),
  look('greyJaw', 'Grey along the jaw', 'Strength of this pair of patches.', 0, 1, 0.05),
  look('greySides', 'Grey in the sideburns', 'Strength of this pair of patches.', 0, 1, 0.05),
  look('greyTemples', 'Grey at the temples', 'Strength of this pair of patches.', 0, 1, 0.05),
  look('browLength', 'Brow length', '1 = as measured, about 7 mm in the middle of the brow.', 0.4, 1.6, 0.05),
  look('browDensity', 'Brow thickness', 'Share of the hairs that show; above 1 the hairs get thicker.', 0.1, 1.6, 0.05),
  look('browDark', 'Brow darkness', 'Pigment. 1 = measured, higher = darker.', 0.1, 4, 0.05),
  look('lashLength', 'Lash length', '1 = about 8 mm on the upper lid, 4 mm on the lower.', 0.3, 1.5, 0.05),
  look('lashDark', 'Lash darkness', 'Pigment. Higher = darker.', 0.1, 4, 0.05),

  // debug
  { key: 'debug', url: ['debug'], group: 'debug', type: 'bool', default: false, label: 'Debug overlay', help: 'State, FPS, VAD, latency, lip plot; also shows every setting.', apply: 'reload' },
  { key: 'perf', url: ['perf'], group: 'debug', type: 'bool', default: false, label: 'Performance readout', help: 'Frame times, draws, the quality tier and why it is that one in a corner, with buttons that copy them or put them in a report: for checking on a phone.', apply: 'live' },
  { key: 'camdebug', url: ['camdebug'], group: 'debug', type: 'bool', default: null, label: 'Camera debug window', help: 'Auto: on with the debug overlay.', apply: 'live' },
  { key: 'expr', url: ['expr'], group: 'debug', type: 'string', default: null, pattern: /^[a-z]+(:[0-9]+(\.[0-9]+)?)?$/i, label: 'Expression', help: 'Loops one expression (e.g. warm, grin, considering; warm:1.4 = stronger), all of them, or off for none. The buttons below play one once.', apply: 'live', debugOnly: true },
  { key: 'scenedebug', url: ['scenedebug'], group: 'debug', type: 'bool', default: false, label: 'Scene editor', help: 'Lighting and scene debug editor.', apply: 'live' },
  { key: 'scene', url: ['scene'], group: 'debug', type: 'string', default: null, pattern: /^[a-z0-9_-]{1,40}$/i, label: 'Scene preset', help: 'A built-in lighting preset by name (plain, window, gallery, dramatic, rembrandt, royal, vandyck; rooms: musicstudio, study, hangar, bridge, circus). Unset: the default scene.', apply: 'reload' },
  { key: 'preset', url: ['preset'], group: 'debug', type: 'string', default: null, maxLength: 20000, label: 'Preset (JSON or /scenes/ path)', help: 'Wins over the scene preset.', apply: 'reload' },

  { key: 'env', url: ['env'], group: 'debug', type: 'enum', default: null, options: [{ value: 'studio', label: 'Procedural studio' }, ...Object.entries(hdris).map(([value, e]) => ({ value, label: e.label }))], label: 'Environment', help: 'What lights and reflects on the face (HDRIs from Poly Haven). Auto: the scene preset\'s (the default scene\'s is the music hall).', apply: 'reload' },
  { key: 'envbg', url: ['envbg'], group: 'debug', type: 'number', default: null, min: 0, max: 1, step: 0.05, label: 'Environment as background: blur', help: 'Shows the environment behind the head with this blur. Auto: the page background.', apply: 'reload' },
  { key: 'envrot', url: ['envrot'], group: 'debug', type: 'number', default: null, min: -180, max: 180, step: 5, unit: '°', label: 'Environment rotation', help: 'Turns the environment about the head.', apply: 'reload' },
  { key: 'envint', url: ['envint'], group: 'debug', type: 'number', default: null, min: 0, max: 3, step: 0.05, label: 'Environment intensity', help: 'How strongly the environment lights the face. Auto: the environment\'s own default.', apply: 'reload' },

  { key: 'nosw', url: ['nosw'], group: 'debug', type: 'bool', default: false, label: 'No asset cache', help: 'Removes the service worker that keeps models and other large files between visits, and empties its cache.', apply: 'reload' },

  // kiosk
  { key: 'kiosk', url: ['kiosk'], group: 'kiosk', type: 'bool', default: false, label: 'Kiosk mode', help: 'Hides the cursor, blocks zoom, heartbeats to the local kiosk agent.', apply: 'reload' },
  { key: 'kioskcal', url: ['kioskcal'], group: 'kiosk', type: 'bool', default: false, label: 'Eye contact calibration by voice', help: 'Lets "look at me" recalibrate the camera position on the kiosk. Off: the kiosk keeps its fixed calibration.', apply: 'reload' },
  { key: 'kioskscenes', url: ['kioskscenes'], group: 'kiosk', type: 'bool', default: false, label: 'Rooms, looks and tricks by voice', help: 'Lets visitors at the kiosk say "take me to the hangar", "put on the suit", "grow your beard" or "turn on the horn". A change lasts until the page reloads or "back to normal".', apply: 'reload' },
  { key: 'kioskmirror', url: ['kioskmirror'], group: 'kiosk', type: 'bool', default: false, label: 'Mirror mode by voice', help: 'Lets visitors at the kiosk say "copy me".', apply: 'reload' },
  { key: 'screenheight', url: ['screenheight'], group: 'kiosk', type: 'number', default: null, min: 30, max: 300, step: 1, label: 'Screen height (cm)', help: 'The height of the picture on the screen, for the life-size framing. Auto: 144, a 65-inch screen on its side.', apply: 'live' },
  { key: 'kioskport', url: ['kioskport'], group: 'kiosk', type: 'number', default: null, min: 1024, max: 65535, step: 1, label: 'Kiosk agent port', help: 'On 127.0.0.1 (9333).', apply: 'reload' },
];

export const SETTING = Object.fromEntries(SETTINGS.map((d) => [d.key, d])) as Record<string, SettingDef>;

/** Parses a URL value; undefined if it isn't valid (then the next source wins). */
export function parseValue(d: SettingDef, raw: string): SettingValue | undefined {
  const v = raw.trim();
  switch (d.type) {
    case 'bool':
      if (v === '' || /^(1|true|on|yes)$/i.test(v)) return true;
      if (/^(0|false|off|no)$/i.test(v)) return false;
      return undefined;
    case 'number': {
      if (d.aliases && v in d.aliases) return d.aliases[v]!;
      return validate(d, v === '' ? NaN : Number(v));
    }
    case 'enum':
      return validate(d, d.aliases && v in d.aliases ? d.aliases[v]! : v);
    case 'string':
      return validate(d, d.choices === 'models' ? v.replace(/\.glb$/i, '') : v);
  }
}

/** Checks a typed value (saved, or from the menu): numbers are clamped and stepped, the rest must fit. */
export function validate(d: SettingDef, v: unknown): SettingValue | undefined {
  if (v === null) return null;
  switch (d.type) {
    case 'bool':
      return typeof v === 'boolean' ? v : undefined;
    case 'number': {
      if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
      const c = Math.min(d.max, Math.max(d.min, v));
      return Number(c.toFixed(6));
    }
    case 'enum':
      return typeof v === 'string' && d.options.some((o) => o.value === v) ? v : undefined;
    case 'string':
      if (typeof v !== 'string' || !v || v.length > (d.maxLength ?? 200)) return undefined;
      return !d.pattern || d.pattern.test(v) ? v : undefined;
  }
}

/** The URL form of a value. */
export function formatValue(d: SettingDef, v: SettingValue): string {
  if (d.type === 'bool') return v ? '1' : '0';
  if (d.key === 'clay') return v === 'on' ? '1' : String(v);
  return String(v);
}

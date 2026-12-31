// The session protocol between the client and any session server (docs/architecture/session-protocol.md).
// The client depends only on these messages, never on which STT/LLM/TTS or speech-to-speech engine is behind them.
// JSON text frames carry these messages; binary frames carry raw audio (client: PCM16 mono at the rate announced in
// session.start; server: the format announced in audio.start, which precedes a turn's first binary frame).

import type { ReportContext } from './reports';

export const PROTOCOL_VERSION = 3;

/** Server audio for a turn: raw signed 16-bit little-endian mono PCM at `sampleRate`. */
export const PCM16_MIME = 'audio/pcm;encoding=s16le;channels=1';

/**
 * How the visitor sounded this turn, judged from their words only (server/src/mood.ts). A hint for tone, expression
 * and voice; not a diagnosis, never stored.
 */
export const MOODS = ['upbeat', 'neutral', 'curious', 'frustrated', 'sad', 'distressed', 'hostile'] as const;
export type Mood = (typeof MOODS)[number];

/** Limits the server enforces; the client uses them for its UI. */
export const MAX_INPUT_CHARS = 500;

/** Voice input: the client sends PCM16 mono at this rate (it may announce another in session.start). */
export const INPUT_SAMPLE_RATE = 16000;
/** Longest utterance the server accepts; the client ends an utterance itself before this. */
export const MAX_UTTERANCE_SECONDS = 15;

/**
 * How the visitor's utterances end: `handsfree` (default) = the client's VAD or the server's streaming end of turn
 * (`input.endpoint`); `ptt` = only the visitor's release (`audio.end`), however long they pause while holding.
 */
export type AudioMode = 'ptt' | 'handsfree';

/** Limits on the one approved picture (vision.frame): the server refuses anything larger. */
export const MAX_PICTURE_BYTES = 200_000;
export const MAX_PICTURE_SIDE = 512;

/**
 * One area the device covered in the approved picture, in shares of its width and height (0..1, two decimals). `face`: a
 * face was found there. `maybe`: something that could be one. `tap`: the visitor covered it.
 */
export const COVER_KINDS = ['face', 'maybe', 'tap'] as const;
export type Cover = { kind: (typeof COVER_KINDS)[number]; x: number; y: number; w: number; h: number };
export const MAX_COVERS = 64;

/** Why the client gave up on a `vision.request`. */
export const VISION_CANCEL_REASONS = ['declined', 'timeout', 'no_camera', 'no_detector'] as const;
export type VisionCancelReason = (typeof VISION_CANCEL_REASONS)[number];

/**
 * A change asked for by voice. `room`: an id in config/rooms.json, or `default` / `plain` (no room); it brings the
 * room's own clothes. `wear`: ids in config/wardrobe.json, over the room's own for this visit. The rest is additive
 * and also lasts for the page view: `hair` / `beard` a length level (0 = as set; shared/looks.ts), `honk` the joke horn
 * on or off, or once now, `paint` clown face paint, `wind` a preset, `framing` one step wider (1) or closer (-1) or a
 * framing, `face` an expression id, `style` (additive) a config/styles.json id or `off` over the room's own, `reset`
 * undoes all of these and what came before.
 */
export type SceneChange = {
  room?: string;
  wear?: Partial<Record<'outfit' | 'hat' | 'glasses' | 'wig', string>>;
  drunk?: boolean;
  hair?: number;
  beard?: number;
  honk?: boolean | 'now';
  paint?: boolean;
  wind?: 'fan' | 'off';
  framing?: 1 | -1 | 'full';
  face?: string;
  style?: string;
  reset?: boolean;
};

export const CALIBRATION_RESULTS = ['ok', 'no_face', 'unsteady', 'kept'] as const;
export type CalibrationResult = (typeof CALIBRATION_RESULTS)[number];

export type ClientMessage =
  /**
   * `turnstileToken`: a fresh Cloudflare Turnstile token when `/api/config` returns a `turnstileSiteKey`. `vision`
   * (additive): this client can ask for consent, cover faces and send one picture; without it no `vision.request` comes.
   * `device` (additive): `camera` = this client can turn a camera on and off by voice; without it no camera command
   * comes. `kiosk` = an installation. `calibrate` = it can calibrate eye contact when asked (`eye_contact`).
   * `scenes` = it can change the room and what he wears when asked (`scene`).
   * `mirror` = it can copy the visitor's expression when asked (`mirror_on` / `mirror_off`).
   * `report` = it can open its "Report a problem" form when asked (`report.status form`).
   * `remember` = it can keep the visitor's name in its own storage when asked (`remember_me` / `forget_me`).
   */
  | { type: 'session.start'; protocol: number; inputSampleRate?: number; turnstileToken?: string; audioMode?: AudioMode; vision?: boolean; device?: { camera?: boolean; kiosk?: boolean; calibrate?: boolean; scenes?: boolean; mirror?: boolean; report?: boolean; remember?: boolean; styles?: boolean } }
  /** changes the audio mode from the next utterance on (optional; older servers ignore it) */
  | { type: 'audio.mode'; mode: AudioMode }
  | { type: 'text.input'; text: string }
  /** ends the utterance sent as binary frames since the last audio.end/audio.cancel: transcribe and answer it */
  | { type: 'audio.end' }
  /** discards the utterance in progress (a false start) */
  | { type: 'audio.cancel' }
  | { type: 'interrupt' }
  /**
   * additive (optional, protocol 3): how many people the camera sees facing the screen (0 = unknown or nobody; the
   * server clamps to 0..9), sent when it changes and the camera is on. A count only: no identities, no images. The
   * server adds a short line to the prompt so the persona can address a group or welcome someone who just joined.
   */
  | { type: 'presence'; people: number }
  /**
   * additive (optional, protocol 3): from a `device.camera` client, whether its camera is on, and whether the browser
   * has already granted it (`granted` false: turning it on needs a tap). Sent when the session is ready and on changes.
   */
  | { type: 'camera.state'; on: boolean; granted: boolean }
  /**
   * additive: how the calibration asked for by `ui.command eye_contact` went; he says a line about it. `ok` = saved;
   * the others kept the old calibration: no face, not steady or not facing the screen, or an implausible or much worse
   * reading. Sent once per request; a calibration that never ran (no camera) sends nothing.
   */
  | { type: 'calibration.result'; result: CalibrationResult }
  /**
   * additive (optional, protocol 3): what Owyn is wearing and the room he appears in, as ids only (`suit`, `study`; letters,
   * digits, `-` and `_`, max 40). Sent once the session is ready and when either changes; each message replaces the last, and
   * an absent id means unknown. The server may adjust his manner to them; ids it doesn't know do nothing.
   */
  | { type: 'scene'; outfit?: string; scene?: string; jokes?: boolean; drunk?: boolean; hair?: number; beard?: number; style?: string }
  /** additive: the room asked for by `ui.command scene` couldn't be shown; he says so. Sent at most once per request */
  | { type: 'scene.failed' }
  /**
   * additive: the page's technical details (shared/reports.ts, REPORT_CONTEXT) for the report being told to Owyn, in answer
   * to `report.status open`. Taken once per draft and only while one is open; they are published only with a report the
   * visitor confirms.
   */
  | { type: 'report.context'; context: ReportContext }
  /** additive (optional, protocol 3): the "Show Owyn" button; the same as saying "what do you see?" */
  | { type: 'vision.ask' }
  /**
   * additive: the picture the visitor approved, faces covered, as base64 JPEG (MAX_PICTURE_BYTES, MAX_PICTURE_SIDE, no
   * metadata segments but JFIF). `id` is the open `vision.request`'s and works once. `shown` lists the faces left
   * uncovered (throwaway numbers); each needs a stored permission, so today it must be empty.
   * `covers` (additive): where the patches are, so that he never takes a covered person for an empty room. `[]` = nothing
   * was covered; left out = unknown, treated as covered.
   */
  | { type: 'vision.frame'; id: string; mime: 'image/jpeg'; data: string; shown: number[]; covers?: Cover[] }
  /** additive: no picture will come for this request */
  | { type: 'vision.cancel'; id: string; reason: VisionCancelReason };

/**
 * One timed mouth shape: `t` is seconds from the first sample of the turn's audio, `viseme` an Oculus viseme name
 * (`viseme_sil`, `viseme_PP`, `viseme_FF`, `viseme_TH`, `viseme_DD`, `viseme_kk`, `viseme_CH`, `viseme_SS`,
 * `viseme_nn`, `viseme_RR`, `viseme_aa`, `viseme_E`, `viseme_I`, `viseme_O`, `viseme_U`), held until the next item.
 *
 * Optional (additive, protocol 3): `phoneme` is the ARPAbet phoneme without its stress digit (`AH`, `OW`, `M`; `HH`
 * carries the next vowel's `viseme`), absent on silence. `stress`, on vowels only: 1 = primary stress in a content word
 * (where emphasis lands), 2 = secondary stress or a function word ("to", "you"), 0 = unstressed. Clients that don't
 * know them use `viseme` alone.
 */
export type Viseme = { t: number; viseme: string; weight: number; phoneme?: string; stress?: number };

/**
 * Whole-service state from the daily spend cap: `normal`; `text_only` (replies come as text, no audio); `closed`
 * (no turns until the budget resets at 00:00 UTC). Sent after `session.ready` and whenever it changes.
 */
export type ServiceState = 'normal' | 'text_only' | 'closed';

/**
 * WebSocket close codes the server uses when it ends a session on purpose. The client should not reconnect on its
 * own after these (wait for the visitor to do something).
 *
 * `limited` (4029): refused for a limit, after an `error` message: too many open sessions (`code: 'limited'`), or
 * messages (audio frames and control messages are budgeted separately) faster than the server allows
 * (`code: 'rate_limited'`, close reason `flood`).
 */
export const CLOSE_CODES = { idle: 4000, sessionTooLong: 4001, limited: 4029, challengeFailed: 4003 } as const;

export type TurnEndReason = 'complete' | 'interrupted' | 'error';

export type ServerMessage =
  | { type: 'session.ready'; protocol: number; sessionId: string; limits?: { maxSessionSeconds: number; idleSeconds: number } }
  | { type: 'service.status'; state: ServiceState; message?: string }
  | { type: 'transcript.partial' | 'transcript.final'; text: string }
  /**
   * the server ended the utterance in progress (streaming STT end of turn): stop sending audio, send `audio.end` as
   * the acknowledgement (the server ignores it and drops frames until then) and show "thinking". Only sent when
   * `/api/config` voice.serverEndpoint is true.
   */
  | { type: 'input.endpoint' }
  /**
   * additive hint (optional, protocol 3): the reply won't be ready soon (no reply text released to TTS within
   * TURN_SLOW_HINT_MS of the turn's start: `pending`; or the LLM is falling back: `fallback`; or a tool call (a web
   * lookup) started: `tool`), so the client may cover the wait with a filler earlier (for `tool`, a "let me look that
   * up" clip; or a picture is being looked at: `vision`, treated like `tool`). At most once per reason per turn; never
   * after the turn's first audio.
   */
  | { type: 'turn.slow'; reason: 'pending' | 'fallback' | 'tool' | 'vision' }
  /**
   * additive (optional, protocol 3): a tool call started or finished, for the ?debug=1 overlay. Names the tool only,
   * never its arguments. Clients that don't know it ignore it.
   */
  | { type: 'tool.status'; tool: string; state: 'start' | 'done' | 'error'; ms?: number }
  /**
   * additive (optional, protocol 3): the visitor's mood this turn, so the client can pick an expression. Sent after
   * the input (voice: after `transcript.final`) and again if a second reading changes it. Older clients ignore it.
   */
  | { type: 'mood'; mood: Mood }
  /**
   * additive (optional, protocol 3): ask the visitor for one picture. Random single-use id, one open at a time (a new
   * one replaces it), void after `expiresMs`. Only sent to a client that said `vision` in session.start.
   */
  | { type: 'vision.request'; id: string; expiresMs: number }
  /** additive: `received` = being looked at, `deleted` = gone from the server's memory, `refused` = never looked at */
  | { type: 'vision.status'; id: string; state: 'received' | 'deleted' | 'refused' }
  /**
   * a command matched on the final transcript. `reveal` / `hide`: the controls; `turn.end` follows, nothing is said.
   * `camera_on` / `camera_off` (only to a `device.camera` client, additive): a short spoken confirmation follows.
   * `eye_contact` (only to a `device.calibrate` client): he asks for a look into his eyes; the client turns the camera
   * on if needed, calibrates once he has said it, and answers `calibration.result`.
   * `mirror_on` / `mirror_off` (only to a `device.mirror` client, additive): copy the visitor's face, on the device
   * (the client turns the camera on if needed), or stop; a spoken line follows.
   * `scene` (only to a `device.scenes` client, with `change`): switch the room, his looks or tricks; a spoken line follows.
   * `help`, additive: show the commands whose ids are in `help` (config/commands.json); his spoken summary follows.
   * `remember_me` (only to a `device.remember` client, with `name`) / `forget_me`, additive: keep the name in this
   * browser, or remove it; a spoken line follows.
   */
  | { type: 'ui.command'; command: UiCommand; change?: SceneChange; name?: string; help?: string[] }
  /**
   * additive: a problem report told to Owyn. `open`: a draft was started, send `report.context`. `form` (only to a
   * `device.report` client): open the page's form with `text`, the visitor's own words or his summary, in it.
   */
  | { type: 'report.status'; state: 'open' | 'form'; text?: string }
  | { type: 'reply.text.delta'; text: string }
  | { type: 'reply.text.done'; text: string }
  | { type: 'audio.start'; mimeType: string; sampleRate: number }
  | { type: 'visemes'; items: Viseme[] }
  /** `timings`: per-stage server times for this turn in ms (TurnTimings), for the ?debug=1 overlay; optional */
  /** `joke` (additive): the reply was a joke and the client asked to know (`scene.jokes`), for a honk after it */
  | { type: 'turn.end'; reason: TurnEndReason; timings?: TurnTimings; joke?: boolean }
  | { type: 'error'; code: ErrorCode; message: string };

/**
 * Server-side stage times of one turn, in ms. `stt`, `firstAudio` are from the input arriving (audio.end/text.input);
 * the others are the stage's own duration. Absent stages did not happen. `models` names what ran each stage.
 */
export type TurnTimings = {
  stt?: number;
  llmFirstToken?: number;
  llmFirstChunk?: number;
  guard?: number;
  ttsFirstAudio?: number;
  /** tool calls of the turn, first start to last end */
  tool?: number;
  firstAudio?: number;
  total?: number;
  models?: Record<string, string>;
};

/**
 * Client latency knobs served in GET /api/config (`voice`), from the server's env (docs/architecture/latency.md,
 * Tuning knobs). Every field is optional; the client keeps its defaults for missing ones.
 */
export type VoiceTuning = {
  /** VAD silence before the end of an utterance, and the slow-talker extension (src/vad.ts) */
  hangoverMs?: number;
  extendMs?: number;
  minPhraseMs?: number;
  tailRatio?: number;
  /** neural VAD (Silero, src/silero.ts): 1 = on (default), 0 = energy only; speech probability to start / keep going,
   * speech needed to start, and the barge-in bar while Owyn talks (probability held for bargeMs) */
  vadNeural?: number;
  vadProb?: number;
  vadNegProb?: number;
  vadStartMs?: number;
  bargeProb?: number;
  bargeMs?: number;
  /** player buffer before the first reply sample (src/player.ts) */
  playerLeadMs?: number;
  /** filler thresholds, ms after the end of speech (src/fillers.ts) */
  fillerShortAfterMs?: number;
  fillerLongAfterMs?: number;
  /** short filler threshold once turn.slow arrived (ms after the end of speech) */
  fillerShortHintMs?: number;
  /** silence (ms) before the face shows a provisional "heard you" (src/voice.ts onSpeechPause) */
  pauseMs?: number;
  /** whose mouth shapes per sound: `owyn` (default) or `generic` (src/lipprofile.ts) */
  lipProfile?: string;
  /** lip-sync timing (src/lipsync.ts LipSyncOptions): anticipation, dominance attack/release, smoothing, extra latency (ms) */
  lipAnticipationMs?: number;
  lipAttackMs?: number;
  lipReleaseMs?: number;
  lipSmoothMs?: number;
  lipLatencyMs?: number;
  /** how far a phoneme onset may move to meet the audio, ms (0 = off) */
  lipRefineMs?: number;
  /** strength of brow pulses and nods on stressed syllables (1 = default, 0 = off) */
  lipProsody?: number;
  /** jaw and lip activation (1 = normal), left/right imbalance and per-sound variation (0 = none) */
  lipJaw?: number;
  lipLips?: number;
  lipAsymmetry?: number;
  lipVariation?: number;
  /** how much loudness scales the jaw (0..1) */
  lipEnvelope?: number;
  /** opening gain on the blended shapes (1 = none) */
  lipGain?: number;
  /**
   * the server decides the end of a voice turn (streaming STT) and sends `input.endpoint`; the VAD hangover is then
   * only a fallback
   */
  serverEndpoint?: boolean;
};

export type UiCommand = 'reveal' | 'hide' | 'camera_on' | 'camera_off' | 'eye_contact' | 'scene' | 'mirror_on' | 'mirror_off' | 'remember_me' | 'forget_me' | 'help';

export type ErrorCode = 'bad_json' | 'bad_request' | 'busy' | 'rate_limited' | 'too_long' | 'protocol' | 'engine' | 'internal'
  | 'challenge_failed' | 'closed' | 'limited' | 'session_ended';

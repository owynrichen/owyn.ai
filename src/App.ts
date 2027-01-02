// Wires the session, speech player, voice input, avatar and the hidden UI. Voice-first: after one tap the visitor
// just talks (hands-free); everything else is behind the reveal gestures. ?debug=1 shows state/FPS/VAD, ?clay=1
// renders the head untextured (?clay=skin: only the skin), dev builds only: ?head=<name> loads /models/<name>.glb.
import { lipSyncOptions } from './lipsync';
import { LipPlot } from './lipplot';
import { EXPRESSIONS_LIBRARY } from './expressions';
import { expressionTuning } from './expressiontune';
import { OWYN_PRESETS, owynPresetPlayer } from './owynpresets';
import { createAvatar, type AvatarOptions } from './avatar';
import type { Gpu } from './tsl/renderer';
import type { SkinFeatures } from './skin';
import { DEFAULT_HEAD_URL, fetchModels, headUrl } from './head';
import type { ReportCategory } from '../shared/reports';
import { DEFAULT_MODEL } from '../shared/models';
import { SessionClient } from './session';
import { SpeechPlayer } from './player';
import { Honker } from './honk';
import { HelpCard } from './help-card';
import { MORPH_S } from './morph';
import { VoiceLooks } from './voice-looks';
import { StyleControl } from './style-control';
import { effectiveStyle, STYLE_LINES } from '../shared/styles';
import { availableCommands } from '../shared/command-registry';
import { SETTING, type NumberDef } from './settings/registry';
import type { SceneDebug } from './scenedebug';
import { Mic } from './mic';
import { VoiceInput, type VoiceMode } from './voice';
import { SileroScorer } from './silero-client';
import { next, type ConvEvent, type ConvState } from './state';
import { allowPictures, allowReports, listCommands, onRevealGesture, renderShell, setPanel, showRemembered, showYourData, toast } from './ui';
import { canRemember, forget, remember, remembered } from './remember';
import { settings as appSettings, SettingsMenu, type Settings } from './settings';
import { getWind, setHairLook, setReducedMotion, setWind, WIND_PRESETS } from './hair';
import { HAIR_LOOK, type HairLook } from './hairlook';
import { DEFAULT_FILLER_OPTIONS, FillerScheduler, fetchFillers, loadFillers } from './fillers';
import { clientConfig } from './guard/config';
import { FaceCover, LookFlow } from './vision';
import { CameraDebugWindow, CameraEnvControl, CameraGaze, cameraEnvConfigFrom, GazeMarker, Calibrator, applyCalibration, cameraConfigFrom, cameraHelp, cssPxPerMetre, eyesOnScreen, loadCalibration, PANEL_LIMITS } from './camera';
import { showCameraOn, showPicture } from './guard';
import { AttractController, attractConfigFrom, loadGreetings } from './attract';
import { MAX_INPUT_CHARS, type SceneChange, type ServerMessage, type ServiceState, type TurnTimings } from '../shared/protocol';
import { loadPreset, presetForRoom } from './scenedebug/preset';
import { poseFor } from './pose';
import { chooseWear, SLOTS, type Wear, framingOf } from './wardrobe';
import { chooseLayers, LAYER_KEYS } from './layers';
import { heard } from './report/diagnostics';

export type Metrics = {
  state: ConvState;
  started: boolean;
  /** last voice turn, ms from the end of speech (audio.end sent) */
  lastTranscriptMs: number;
  lastFirstAudioMs: number;
  /** first reply sample actually playing, ms from audio.end; plus the VAD silence wait = what the visitor feels */
  lastFirstSampleMs: number;
  lastEndpointMs: number;
  /** the server's stage times for the last turn (turn.end timings) */
  lastTimings: TurnTimings | null;
  /** last voice turn: when a filler started (0: none) and which */
  lastFillerMs: number;
  lastFiller: string;
  sttSeconds: number;
  /** last voice turn, performance.now() times (0: didn't happen); the ?debug=1 overlay shows them from `speechEnd` */
  turn: TurnTrace;
};

/**
 * One voice turn's timeline. `speechEnd` is t0: the client VAD's last speech frame (push-to-talk: the release).
 * `pause` is the provisional "heard" reaction, `thinking` the confirmed one (the utterance was sent).
 */
export type TurnTrace = {
  speechEnd: number;
  pause: number;
  thinking: number;
  audioEnd: number;
  endpoint: number;
  slow: number;
  transcript: number;
  firstText: number;
  audioStart: number;
  firstSample: number;
  fillerAt: number;
};
const emptyTrace = (): TurnTrace => ({ speechEnd: 0, pause: 0, thinking: 0, audioEnd: 0, endpoint: 0, slow: 0, transcript: 0, firstText: 0, audioStart: 0, firstSample: 0, fillerAt: 0 });

/** The overlay line: each mark in ms from the end of speech. */
export function traceLine(t: TurnTrace): string {
  if (!t.speechEnd) return '-';
  const keys = ['pause', 'thinking', 'endpoint', 'audioEnd', 'transcript', 'slow', 'fillerAt', 'firstText', 'audioStart', 'firstSample'] as const;
  return keys.filter((k) => t[k]).map((k) => `${k} ${Math.round(t[k] - t.speechEnd)}`).join('  ');
}

declare global {
  interface Window {
    __owyn?: Metrics;
  }
}

const timingsLine = (t: TurnTimings | null) =>
  t
    ? (['stt', 'llmFirstToken', 'llmFirstChunk', 'guard', 'ttsFirstAudio', 'firstAudio'] as const)
        .filter((k) => t[k] !== undefined)
        .map((k) => `${k} ${t[k]}`)
        .join('  ')
    : '-';

/** ?vad=energy|silero wins; then the server's VAD_NEURAL=0; then Silero except on the low shading tier (weak device). */
export function vadKindFrom(param: string | null, neural: number | undefined, tier: string): 'silero' | 'energy' {
  if (param === 'energy' || param === 'silero') return param;
  if (neural === 0) return 'energy';
  return tier === 'low' ? 'energy' : 'silero';
}

/** Shading from the settings (src/settings/registry.ts): skin, tier; debug only: tone and the per-feature switches. */
function shadingOptions(store: Settings): Pick<AvatarOptions, 'skin' | 'tier' | 'features' | 'tone'> {
  const out: Pick<AvatarOptions, 'skin' | 'tier' | 'features' | 'tone'> = {
    skin: store.str('skin') as AvatarOptions['skin'],
    tier: store.str('tier') as AvatarOptions['tier'],
  };
  const tone = store.str('tone');
  if (tone) out.tone = tone as AvatarOptions['tone'];
  const features: Partial<SkinFeatures> = {};
  for (const k of ['sss', 'wrinkle', 'detail', 'ao', 'dual', 'trans', 'shadow', 'eyeocc', 'eyeedge', 'tear', 'hairsoft'] as const) {
    const v = store.bool(k);
    if (v !== null) features[k] = v;
  }
  if (Object.keys(features).length) out.features = features;
  return out;
}

/** quiet between his "look into my eyes" and the sample */
const BEAT_MS = 700;
/** "have a drink" wears off by itself after this long */
const DRUNK_MS = 4 * 60_000;

/** `gpu`: draw with WebGPU (src/gpu.ts) */
export function initApp(root: HTMLElement, gpu: Gpu | null = null) {
  // every URL param goes through the settings registry (URL > saved on this device > default); `params` is the
  // effective values in URL form for the module parsers (camera/, attract/, scenedebug/)
  const store = appSettings();
  const params = store.params();
  const preset = loadPreset(params);
  // Handle failures immediately for the body, while the scene loader reports them after the head is ready.
  const safePreset = preset.catch(() => null);
  // the wardrobe: settings over the room's own (src/wardrobe.ts); the room follows the scene, live in the editor too
  let room: string | null = null;
  // asked for by voice: for this visit only, never saved; a new room brings its own clothes again
  const voiced = new VoiceLooks();
  const wear = () => chooseWear(Object.fromEntries(SLOTS.map((k) => [k, voiced.held.wear[k] ?? store.str(k)])), room);
  const debug = store.bool('debug') === true;
  const mode = () => store.str('mode') as VoiceMode;
  const ui = renderShell(root);
  const clay = store.str('clay');
  // the head models the server lists (GET /api/models): the View > Head model choices and the ?head= allow-list
  const models = fetchModels();
  const modelNames = models.then((m) => m?.map((x) => x.name) ?? null);
  const wantHead = () => store.str('head') ?? DEFAULT_MODEL;
  // the kiosk shows him life size unless told otherwise
  const framingAsked = () => voiced.held.framing ?? store.str('framing') ?? (params.get('kiosk') === '1' ? 'life' : null);
  const avatar = createAvatar(ui.canvas, {
    clay: clay === 'skin' ? 'skin' : clay === 'on',
    blink: store.str('blink') as AvatarOptions['blink'],
    headUrl: wantHead() === DEFAULT_MODEL ? DEFAULT_HEAD_URL : modelNames.then((names) => headUrl(wantHead(), names, import.meta.env.DEV)),
    ...shadingOptions(store),
    body: store.bool('body') !== false,
    framing: framingOf(framingAsked()),
    screenHeight: store.num('screenheight') ?? undefined,
    cloth: store.bool('cloth') === true,
    gpu,
    pacing: store.bool('pacing') !== false,
  });
  // the style over the picture (src/style-control.ts): voice, then the setting, then the room's own
  const styles = new StyleControl(avatar.styleHost(), () => toast(ui, STYLE_LINES.slow, 6000));
  // the feature switch: off, there is no style at all, so no pass and no chunk
  const stylesOn = store.bool('styles') === true;
  const styleNow = () => !stylesOn ? null : effectiveStyle(voiced.held.style, store.str('style'), room);
  const showStyle = () => styles.show(styleNow(), { strength: store.num('stylestrength') ?? 1, guard: store.bool('styleguard') !== false, brush: store.num('oilbrush') ?? undefined });
  // told to the server too (ids only), once there is a session
  let reportScene = (_newSession?: boolean) => {};
  const layers = (outfit: string) => voiced.layers(chooseLayers(Object.fromEntries(LAYER_KEYS.map((k) => [k, store.num(k)])), outfit, room));
  const dress = () => {
    const w = wear();
    avatar.setWear(w);
    avatar.setStance(poseFor(room, store.str('pose')));
    avatar.setLayers(layers(w.outfit));
    showStyle();
    reportScene();
  };
  dress();
  void safePreset.then((p) => {
    room ??= p?.scene.room ?? null;
    dress();
  });
  for (const k of SLOTS) store.on(k, () => (delete voiced.held.wear[k], dress()));
  for (const k of LAYER_KEYS) store.on(k, () => ((k === 'facepaint' || k === 'rednose') && voiced.release('paint'), dress()));
  store.on('pose', dress);
  store.on('style', () => (voiced.release('style'), styles.retry(), dress()));
  for (const k of ['stylestrength', 'oilbrush', 'styleguard']) store.on(k, showStyle);
  store.on('screenheight', (v) => avatar.setScreenHeight(typeof v === 'number' ? v : 144));
  // the clown horn (src/honk.ts): with the clown outfit unless the setting says otherwise, and never when muted
  const honker = new Honker();
  const honkLevel = () => store.num('honkvolume') ?? 0.5;
  const honkWanted = () => (voiced.held.honk ?? store.bool('honk') ?? wear().outfit === 'clown') && honkLevel() > 0 && (store.num('volume') ?? 1) > 0;
  store.on('honk', () => voiced.release('honk'));
  for (const k of ['honk', 'honkvolume', 'volume']) store.on(k, () => reportScene());
  // "honk": once, as soon as he has said so
  let honkNow = false;
  // drunk mode: the setting, or what was last asked for by voice (this visit only; a drink wears off)
  let voiceDrunk: boolean | null = null, wearOff = 0;
  const drunk = () => voiceDrunk ?? store.bool('drunk') === true;
  const showDrunk = () => {
    avatar.setDrunk(drunk());
    reportScene();
  };
  store.on('drunk', () => (clearTimeout(wearOff), (voiceDrunk = null), showDrunk()));
  avatar.setDrunk(drunk());
  const player = new SpeechPlayer();
  player.setVolume(store.num('volume') ?? 1);
  const applyMotion = () => {
    const m = store.str('motion');
    setReducedMotion(m === null ? null : m === 'reduce');
    document.documentElement.classList.toggle('reduce-motion', m === 'reduce');
  };
  applyMotion();
  store.on('motion', applyMotion);
  // expressions (src/expressions.ts): automatic reactions are on unless switched off; ?expr= and buttons remain independent
  expressionTuning(); // recipe values tuned on this device (the scene editor's Expressions panel)
  avatar.expressions.setAutomatic(store.bool('expressions') === true);
  store.on('expressions', (v) => (avatar.expressions.setAutomatic(v === true), reportScene()));
  avatar.expressions.setLiveliness(store.str('liveliness'));
  store.on('liveliness', () => avatar.expressions.setLiveliness(store.str('liveliness')));
  avatar.expressions.farView = params.get('kiosk') === '1' || attractConfigFrom(params).kiosk;
  const stillQuery = matchMedia('(prefers-reduced-motion: reduce)');
  const applyExpressionMotion = () => {
    const m = store.str('motion');
    avatar.expressions.player.reducedMotion = m === null ? stillQuery.matches : m === 'reduce';
  };
  applyExpressionMotion();
  store.on('motion', applyExpressionMotion);
  stillQuery.addEventListener('change', applyExpressionMotion);
  const applyParallax = () => {
    const m = store.str('motion');
    avatar.setParallax(store.bool('parallax') === true && !(m === null ? stillQuery.matches : m === 'reduce'));
  };
  applyParallax();
  store.on('parallax', applyParallax);
  store.on('motion', applyParallax);
  stillQuery.addEventListener('change', applyParallax);
  avatar.expressions.force(store.str('expr'));
  store.on('expr', () => avatar.expressions.force(store.str('expr')));
  // View: orbit, spin and the head model apply live (src/avatar.ts setOrbit / setSpin / loadHead)
  avatar.setOrbit(store.bool('orbit') === true);
  avatar.setSpin(store.num('spin') ?? 0);
  store.on('orbit', (v) => avatar.setOrbit(v === true));
  store.on('spin', (v) => avatar.setSpin(Number(v) || 0));
  store.on('framing', () => (voiced.release('framing'), avatar.setFraming(framingOf(framingAsked()))));
  store.on('cloth', (v) => avatar.setCloth(v === true));
  void avatar.setAnimation(store.str('clip'));
  store.on('clip', () => void avatar.setAnimation(store.str('clip')));
  store.on('head', async () => {
    await avatar.ready;
    const url = headUrl(wantHead(), await modelNames, import.meta.env.DEV);
    avatar.loadHead(url).catch((err) => toast(ui, `That head model couldn't be loaded (${err?.message ?? err}).`));
  });
  Object.assign(window, { __owynView: () => avatar.viewDebug() });
  if (debug) Object.assign(window, { __owynMouth: avatar.mouthDebug }); // e2e/client.e2e.ts
  const applyWind = () => {
    if (voiced.held.wind) return setWind(WIND_PRESETS[voiced.held.wind]);
    const name = store.str('wind') ?? 'off';
    const p = WIND_PRESETS[name in WIND_PRESETS ? (name as keyof typeof WIND_PRESETS) : 'off'];
    if (p === WIND_PRESETS.off) return setWind(p);
    setWind({ strength: store.num('windstrength') ?? p.strength, dir: store.num('winddir') ?? p.dir, gust: store.num('windgust') ?? p.gust });
  };
  applyWind();
  store.on('wind', () => (voiced.release('wind'), applyWind()));
  // a wind slider moved while Off switches to Custom, so it visibly does something (Off stays Off on reset/auto)
  for (const k of ['windstrength', 'winddir', 'windgust'])
    store.on(k, (v) => {
      voiced.release('wind');
      if (v !== null && (store.str('wind') ?? 'off') === 'off') store.set('wind', 'custom');
      else applyWind();
    });
  // Hair and beard: length, thickness and colour, live
  const lookKeys = Object.keys(HAIR_LOOK) as Array<keyof HairLook>;
  setHairLook(Object.fromEntries(lookKeys.map((k) => [k, store.num(k)!])));
  const lengthRange = { hairLength: SETTING.hairLength as NumberDef, beardLength: SETTING.beardLength as NumberDef };
  // `seconds`: grown or trimmed before the visitor's eyes (asked for by voice), not jumped to
  const applyLengths = (seconds = 0) => setHairLook(voiced.lengths({ hairLength: store.num('hairLength')!, beardLength: store.num('beardLength')! }, lengthRange), seconds);
  for (const k of lookKeys)
    store.on(k, (v) => {
      if (k === 'hairLength') voiced.release('hair');
      if (k === 'beardLength') voiced.release('beard');
      setHairLook({ [k]: Number(v) });
      applyLengths();
      reportScene();
    });
  // View > Show wind (auto: with ?debug=1): fan, streamlines and readout (src/windviz.ts, created on first show)
  let windViz: import('./windviz').WindViz | null = null;
  const syncWindViz = async () => {
    const on = store.bool('windviz') ?? store.bool('debug') === true;
    if (on && !windViz) {
      const m = await import('./windviz');
      windViz ??= m.createWindViz(avatar.addOverlay, () => avatar.debugEyes(), document.body);
      Object.assign(window, { __owynWind: windViz });
    }
    windViz?.setVisible(on);
  };
  void syncWindViz();
  store.on('windviz', () => void syncWindViz());

  const metrics: Metrics = { state: 'intro', started: false, lastTranscriptMs: 0, lastFirstAudioMs: 0, lastFirstSampleMs: 0, lastEndpointMs: 0, lastTimings: null, lastFillerMs: 0, lastFiller: '', sttSeconds: 0, turn: emptyTrace() };
  window.__owyn = metrics;

  // fillers: the "fillers" setting is the short threshold (0: off); thresholds apply live (applyVoice)
  const fillersOn = () => store.num('fillers') !== 0;
  const fillers = new FillerScheduler([], { ...DEFAULT_FILLER_OPTIONS });
  let fillerBuffers = new Map<string, AudioBuffer>();
  // fetched now so only decoding is left after the first tap
  let fillerBytes: ReturnType<typeof fetchFillers> | null = null;
  let fillersLoading = false;
  const fetchFillerBytes = () => {
    fillerBytes ??= fetchFillers();
    fillerBytes.catch((err) => console.info('fillers unavailable:', err));
  };
  if (fillersOn()) fetchFillerBytes();
  function ensureFillers() {
    if (!fillersOn() || fillersLoading || !player.context) return;
    fillersLoading = true;
    fetchFillerBytes();
    loadFillers(player.context, fillerBytes ?? undefined).then(
      (f) => {
        fillers.setClips(f.clips);
        fillerBuffers = f.buffers;
      },
      (err) => {
        fillersLoading = false;
        console.info('fillers unavailable:', err);
      },
    );
  }
  let service: ServiceState = 'normal';

  let state: ConvState = 'intro';
  const dispatch = (e: ConvEvent) => {
    const s = next(state, e);
    if (s === state) return;
    state = metrics.state = s;
    avatar.setState(s);
    voice.ownerSpeaking = s === 'speaking';
    document.body.dataset.state = s;
  };

  let slowEarly = false; // turn.slow arrived before the utterance was handed to the filler scheduler
  let connected = false;
  let serverBusy = false; // an input was sent and its turn.end hasn't arrived
  let discarding = false; // ignore the rest of an interrupted turn until its turn.end
  let speechEndAt = 0;
  let endpointAt = 0; // input.endpoint arrival for the utterance in progress
  let pauseAt = 0; // its provisional pause (0: none, or speech resumed)

  // "what do you see?" (src/vision/look.ts): the setting here, VISION=on at the server. The kiosk needs spoken consent first
  const canLook = store.bool('vision') === true && params.get('kiosk') !== '1';
  let look: LookFlow | null = null;
  let lookCamera = false;
  // voice commands (shared/command-registry.ts): what this device can do
  const device = { camera: !!navigator.mediaDevices?.getUserMedia, kiosk: params.get('kiosk') === '1' || attractConfigFrom(params).kiosk };
  // a kiosk keeps its fixed calibration unless set otherwise
  const eyeContact = device.camera && (!device.kiosk || store.bool('kioskcal') === true);
  const scenes = !device.kiosk || store.bool('kioskscenes') === true;
  // ?mirror=1 on a kiosk's address is the operator turning it on
  const mirrorable = device.camera && (!device.kiosk || store.bool('kioskmirror') === true || store.bool('mirror') === true);
  // "remember me" (src/remember.ts): never on a kiosk, which many people share
  const memory = !device.kiosk && canRemember();
  const commandContext = { ...device, eyeContact, scenes, mirror: mirrorable, remember: memory, styles: stylesOn };
  const listed = { ...commandContext, vision: false, reports: false };
  listCommands(ui, listed);
  const lightCamera = () => showCameraOn(camera.active || lookCamera);

  const refresh = () => {
    ui.askBtn.disabled = !connected;
    ui.startBtn.disabled = !connected && !metrics.started;
    ui.pttBtn.hidden = mode() !== 'ptt';
  };

  /** bumped to drop an eye-contact calibration that was asked for and hasn't run */
  let calibrationRun = 0;
  let calibrating = false;

  /** Stops whatever Owyn is doing (barge-in, stop button, new typed question). */
  function interrupt() {
    if (serverBusy) {
      session.send({ type: 'interrupt' });
      discarding = true;
    }
    player.stop();
    fillers.cancel();
    honker.cancel();
    avatar.expressions.interrupt();
    dispatch({ type: 'interrupt' });
  }

  const voice = new VoiceInput({
    sendAudio: (pcm) => session.sendAudio(pcm),
    sendEnd() {
      if (!session.send({ type: 'audio.end' })) {
        toast(ui, 'Reconnecting... say that again in a moment?');
        return false;
      }
      serverBusy = true;
      const now = performance.now();
      // t0 for latency and fillers: when the visitor really stopped (the last speech frame), not when audio.end went
      speechEndAt = Math.min(now, voice.lastSpeechEndAt || now);
      metrics.turn = { ...emptyTrace(), speechEnd: speechEndAt, pause: pauseAt, audioEnd: now, endpoint: endpointAt };
      metrics.lastTranscriptMs = metrics.lastFirstAudioMs = metrics.lastFirstSampleMs = metrics.lastFillerMs = 0;
      metrics.lastEndpointMs = voice.lastEndpointMs;
      metrics.lastTimings = null;
      metrics.lastFiller = '';
      return true;
    },
    sendCancel: () => session.send({ type: 'audio.cancel' }),
    onSpeechStart() {
      endpointAt = pauseAt = 0;
      if (!connected) session.wake();
      // before the utterance's first frame: with push-to-talk the server waits for the release, not its end of turn
      session.send({ type: 'audio.mode', mode: voice.mode === 'ptt' ? 'ptt' : 'handsfree' });
      if (serverBusy || player.playing) interrupt(); // barge-in
      ui.caption.textContent = '';
      dispatch({ type: 'speechStart' });
    },
    onSpeechEnd(sent) {
      dispatch({ type: 'speechEnd', sent });
      if (sent && state === 'thinking') metrics.turn.thinking = performance.now();
    },
    // the "heard you" reaction starts on the VAD's energy drop, ~160 ms after the visitor stops, not after the
    // hangover or the server's end of turn; if they go on, back to listening
    onSpeechPause() {
      if (state !== 'hearing') return;
      pauseAt = performance.now();
      dispatch({ type: 'speechPause' });
    },
    onSpeechResume() {
      pauseAt = 0;
      dispatch({ type: 'speechResume' });
    },
    onUtterance(s, speech) {
      metrics.sttSeconds += s;
      if (!drunk()) fillers.begin(speechEndAt, { voice: true, service, speechSeconds: speech });
      if (slowEarly) fillers.slowHint();
      slowEarly = false;
    },
  });
  // what he wears and the room he's in, for the server (ids only): on every new session and whenever one changes
  let reported = '';
  reportScene = (newSession) => {
    const { hair, beard } = voiced.held, style = styleNow();
    const msg = { type: 'scene' as const, outfit: wear().outfit, ...(style ? { style } : {}), ...(room ? { scene: room } : {}), ...(honkWanted() || store.bool('expressions') === true ? { jokes: true } : {}), ...(drunk() ? { drunk: true } : {}), ...(hair ? { hair } : {}), ...(beard ? { beard } : {}) };
    // the plain T-shirt and no room is what the server assumes anyway
    if (!connected || (!reported && !room && msg.outfit === 'tshirt' && !style && !msg.jokes && !msg.drunk && !hair && !beard) || (!newSession && JSON.stringify(msg) === reported)) return;
    reported = JSON.stringify(msg);
    session.send(msg);
  };
  const session = new SessionClient({
    onStatus(s) {
      connected = s === 'ready';
      if (s !== 'ready') {
        serverBusy = discarding = false;
        fillers.cancel();
        voice.cancel();
        dispatch({ type: 'error' });
      }
      const picture = s === 'closed' ? look?.lost() : null;
      if (picture) toast(ui, picture, 6000);
      else if (s === 'closed') toast(ui, 'Reconnecting...');
      if (s === 'ready' && ui.toast.textContent === 'Reconnecting...') toast(ui, '');
      refresh();
      if (s === 'ready') {
        reportScene(true);
        kioskStart();
        reportCamera();
      }
    },
    onAudio(pcm) {
      if (discarding) return;
      const first = !metrics.lastFirstAudioMs && speechEndAt;
      if (first) metrics.lastFirstAudioMs = Math.round(performance.now() - metrics.turn.audioEnd);
      player.addAudio(pcm);
      if (first) {
        metrics.lastFirstSampleMs = metrics.lastFirstAudioMs + player.firstSampleDelayMs;
        metrics.turn.firstSample = performance.now() + player.firstSampleDelayMs;
      }
    },
    onMessage(m: ServerMessage) {
      // also from a turn that was interrupted: what happened to the picture is always shown
      if (m.type === 'vision.status') return look?.message(m);
      if (m.type === 'report.status') return reportStatus(m);
      if (discarding) {
        if (m.type === 'vision.request') session.send({ type: 'vision.cancel', id: m.id, reason: 'declined' });
        if (m.type === 'turn.end') {
          discarding = false;
          serverBusy = false;
        }
        return;
      }
      switch (m.type) {
        case 'transcript.partial':
          avatar.expressions.visitorSaid(m.text);
          break;
        case 'transcript.final':
          if (speechEndAt) metrics.lastTranscriptMs = Math.round(performance.now() - metrics.turn.audioEnd);
          if (speechEndAt) metrics.turn.transcript ||= performance.now();
          fillers.transcript(m.text);
          avatar.expressions.visitorSaid(m.text);
          heard('visitor', m.text);
          if (m.text) ui.caption.innerHTML = `<span class="you"></span>`;
          ui.caption.querySelector('.you')?.append(m.text);
          break;
        case 'mood':
          avatar.expressions.visitorMood(m.mood);
          break;
        case 'input.endpoint':
          endpointAt = performance.now();
          voice.endpoint();
          break;
        case 'turn.slow':
          if (speechEndAt) metrics.turn.slow ||= performance.now();
          if (fillers.active) {
            if (m.reason === 'tool' || m.reason === 'vision') fillers.lookupHint();
            else fillers.slowHint();
          }
          else if (voice.listening) slowEarly = true;
          break;
        case 'vision.request':
          fillers.cancel();
          look?.message(m);
          break;
        case 'ui.command':
          fillers.cancel();
          if (m.command === 'remember_me' || m.command === 'forget_me') {
            if (!memory) break;
            if (m.command === 'forget_me') forget();
            else if (!remember(m.name ?? '')) toast(ui, "This browser wouldn't keep your name.", 6000);
            showRemembered(ui, remembered());
          }
          else if (m.command === 'camera_on') void cameraOnByVoice();
          else if (m.command === 'eye_contact') void calibrateByVoice();
          else if (m.command === 'mirror_off') store.set('mirror', false);
          else if (m.command === 'mirror_on') {
            if (!mirrorable) break;
            store.set('mirror', true);
            void cameraOnByVoice();
          }
          else if (m.command === 'help') {
            setPanel(ui, false);
            helpCard.show(m.help ?? []);
          }
          else if (m.command === 'scene') {
            if (scenes && m.change) void changeScene(m.change);
          } else if (m.command === 'camera_off') {
            calibrationRun++;
            ui.cameraOffer.hidden = true;
            camera.stop();
          } else setPanel(ui, m.command === 'reveal');
          break;
        case 'reply.text.delta':
          if (speechEndAt) metrics.turn.firstText ||= performance.now();
          if (!ui.caption.querySelector('.owyn')) ui.caption.append(Object.assign(document.createElement('span'), { className: 'owyn' }));
          ui.caption.querySelector('.owyn')!.append(m.text);
          heard('owyn', m.text);
          avatar.expressions.replyDelta(m.text);
          avatar.gestures.say(m.text);
          break;
        case 'audio.start':
          fillers.cancel(); // the player hands off from a filler still playing
          player.begin(m.sampleRate);
          if (speechEndAt) metrics.turn.audioStart ||= performance.now();
          dispatch({ type: 'audioStart' });
          break;
        case 'visemes':
          player.addVisemes(m.items);
          break;
        case 'service.status':
          service = m.state;
          break;
        case 'turn.end':
          if (m.timings) metrics.lastTimings = m.timings;
          serverBusy = false;
          fillers.cancel();
          dispatch({ type: 'turnEnd' });
          honker.turnEnd(!!m.joke && m.reason === 'complete' && honkWanted());
          if (m.joke && m.reason === 'complete') avatar.expressions.joke();
          if (m.joke && honkWanted() && player.context) honker.load(player.context).catch((err) => console.info('honk unavailable:', err));
          break;
        case 'error':
          toast(ui, m.message);
          ui.log.textContent = m.message;
          if (m.code !== 'busy') {
            serverBusy = false;
            fillers.cancel();
            player.stopFiller();
            dispatch({ type: 'error' });
          }
          break;
      }
    },
  }, undefined, canLook, { ...device, calibrate: eyeContact, scenes, mirror: mirrorable, report: !device.kiosk, remember: memory, styles: stylesOn });

  // latency knobs: a setting (URL or saved, src/settings) wins, then the server's /api/config `voice`, then the
  // module default. Re-applied live whenever one of these settings changes.
  let menu: SettingsMenu | null = null;
  let serverVoice: NonNullable<Awaited<ReturnType<typeof clientConfig>>['voice']> = {};
  const vadDefaults = { ...voice.vad.o, pauseMs: voice.pauseMs, lead: player.lead * 1000 };
  function applyVoice() {
    const t = serverVoice;
    const num = (k: string) => store.num(k) ?? undefined;
    const vad = voice.vad.o;
    vad.hangoverMs = num('hangover') ?? t.hangoverMs ?? vadDefaults.hangoverMs;
    vad.extendMs = num('extend') ?? t.extendMs ?? vadDefaults.extendMs;
    vad.minPhraseMs = t.minPhraseMs ?? vadDefaults.minPhraseMs;
    vad.tailRatio = t.tailRatio ?? vadDefaults.tailRatio;
    voice.pauseMs = num('pause') ?? t.pauseMs ?? vadDefaults.pauseMs;
    vad.prob = num('vadprob') ?? t.vadProb ?? vadDefaults.prob;
    vad.negProb = t.vadNegProb ?? vadDefaults.negProb;
    vad.neuralStartMs = t.vadStartMs ?? vadDefaults.neuralStartMs;
    vad.bargeProb = num('bargeprob') ?? t.bargeProb ?? vadDefaults.bargeProb;
    vad.bargeMs = num('bargems') ?? t.bargeMs ?? vadDefaults.bargeMs;
    const kind = vadKindFrom(store.str('vad'), t.vadNeural, avatar.tier());
    if (kind !== vadChoice) {
      vadChoice = kind;
      if (voice.mode === 'handsfree') applyVad();
    }
    player.lead = (num('lead') ?? t.playerLeadMs ?? vadDefaults.lead) / 1000;
    player.lip = lipSyncOptions(t as Partial<Record<string, number | string>>, store.params());
    const d = DEFAULT_FILLER_OPTIONS;
    fillers.o = {
      ...fillers.o,
      shortAfterMs: (fillersOn() ? num('fillers') : undefined) ?? t.fillerShortAfterMs ?? d.shortAfterMs,
      shortHintMs: num('fillerHint') ?? t.fillerShortHintMs ?? d.shortHintMs,
      longAfterMs: num('fillerLong') ?? t.fillerLongAfterMs ?? d.longAfterMs,
    };
    if (!fillersOn()) fillers.cancel();
    else if (metrics.started) ensureFillers();
  }
  const VOICE_KEYS = ['hangover', 'extend', 'pause', 'vadprob', 'bargeprob', 'bargems', 'vad', 'lead', 'fillers', 'fillerHint', 'fillerLong', 'lipProfile', 'lipAhead', 'lipAttack', 'lipRelease', 'lipJaw', 'lipEnv', 'lipGain', 'lipSmooth', 'lipLips', 'lipAsym', 'lipVary', 'lipRefine', 'lipProsody', 'lipLatency'];
  for (const k of VOICE_KEYS) store.on(k, applyVoice);
  void clientConfig().then(({ voice: t = {}, vision, reports }) => {
    if (vision && canLook) startLooking();
    if (reports && !device.kiosk) offerReports(reports);
    serverVoice = t;
    applyVoice();
    menu?.sync();
  });

  let mic: Mic | null = null;
  // neural VAD (src/silero-client.ts), loaded once hands-free starts; energy until it's ready or if it fails
  let vadChoice: 'silero' | 'energy' = vadKindFrom(store.str('vad'), undefined, avatar.tier());
  let scorer: SileroScorer | null = null;
  function applyVad() {
    if (vadChoice === 'silero') voice.setScorer((scorer ??= new SileroScorer()));
    else voice.setScorer(null);
  }

  let settingMode = false;
  async function setMode(mode: VoiceMode) {
    settingMode = true;
    if (store.str('mode') !== mode) store.set('mode', mode);
    settingMode = false;
    ui.modeSelect.value = mode;
    refresh();
    if (mode === 'off') {
      voice.setMode('off');
      mic?.stop();
      return;
    }
    try {
      player.unlock();
      mic ??= new Mic(player.context!, (pcm) => {
        if (!look?.open) voice.frame(pcm);
      });
      avatar.note('microphone asked for');
      await mic.start();
      avatar.note('microphone on');
      voice.setMode(mode);
      if (mode === 'handsfree') applyVad();
    } catch (err) {
      console.info('microphone unavailable:', err);
      voice.setMode('off');
      ui.modeSelect.value = 'off';
      toast(ui, 'No microphone, so type to Owyn instead.', 6000);
      setPanel(ui, true);
    }
  }

  // first run: one tap unlocks audio and the mic, then the moment disappears
  ui.startBtn.addEventListener('click', () => {
    if (metrics.started) return;
    metrics.started = true;
    avatar.note('start tapped');
    player.unlock();
    ensureFillers();
    ensureGreetings();
    dispatch({ type: 'start' });
    ui.intro.classList.add('gone');
    setTimeout(() => ui.intro.remove(), 900);
    void setMode(mode());
    // a remembered name goes to the conversation as if said, when they start by tapping to talk
    const me = memory && !starting ? remembered() : null;
    if (me) sendText(`Hi, I'm ${me.name}.`);
  });

  /** set while typing or a button starts the page: their own question comes first */
  let starting = false;
  function startQuietly() {
    if (metrics.started) return;
    starting = true;
    ui.startBtn.click();
    starting = false;
  }

  function sendText(text: string) {
    if (!session.send({ type: 'text.input', text })) return false;
    heard('visitor', text);
    serverBusy = true;
    speechEndAt = 0;
    avatar.expressions.newTurn();
    avatar.gestures.newTurn();
    avatar.expressions.visitorSaid(text);
    dispatch({ type: 'textSent' });
    return true;
  }

  function ask() {
    const text = ui.input.value.trim().slice(0, MAX_INPUT_CHARS);
    if (!text) return;
    player.unlock(); // within the click/keypress gesture
    startQuietly();
    interrupt();
    voice.cancel();
    ui.caption.textContent = '';
    ui.log.textContent = '';
    if (sendText(text)) ui.input.value = '';
  }

  if (memory) {
    showRemembered(ui, remembered());
    const press = () => {
      if (remembered()) forget();
      else if (!remember(ui.rememberName.value)) {
        ui.rememberStatus.textContent = 'Just a first name, in letters.';
        return;
      }
      showRemembered(ui, remembered());
    };
    ui.rememberBtn.addEventListener('click', press);
    ui.rememberName.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') press();
    });
  }
  ui.askForm.addEventListener('submit', (e) => {
    e.preventDefault();
    ask();
  });
  ui.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      ask();
    }
  });
  ui.lookBtn.addEventListener('click', () => {
    if (look?.open) return;
    player.unlock();
    startQuietly();
    interrupt();
    voice.cancel();
    ui.caption.textContent = '';
    if (!session.send({ type: 'vision.ask' })) return toast(ui, 'Reconnecting... try that again in a moment?');
    serverBusy = true;
    speechEndAt = 0;
    avatar.expressions.newTurn();
    avatar.gestures.newTurn();
    dispatch({ type: 'textSent' });
  });
  ui.stopBtn.addEventListener('click', () => {
    calibrationRun++;
    voice.cancel();
    interrupt();
  });
  // the panel's quick controls and the Settings menu share the same settings
  ui.modeSelect.value = mode();
  ui.modeSelect.addEventListener('change', () => void setMode(ui.modeSelect.value as VoiceMode));
  store.on('mode', () => {
    if (metrics.started && !settingMode) void setMode(mode());
    ui.modeSelect.value = mode();
    refresh();
  });
  const applyCaptions = () => {
    ui.captionsToggle.checked = store.bool('captions') === true;
    ui.caption.hidden = !ui.captionsToggle.checked;
  };
  applyCaptions();
  store.on('captions', applyCaptions);
  ui.captionsToggle.addEventListener('change', () => store.set('captions', ui.captionsToggle.checked));
  ui.volume.value = String(store.num('volume') ?? 1);
  ui.volume.addEventListener('input', () => store.set('volume', Number(ui.volume.value)));
  store.on('volume', () => {
    const v = store.num('volume') ?? 1;
    player.setVolume(v);
    if (document.activeElement !== ui.volume) ui.volume.value = String(v);
  });
  const ptt = (down: boolean) => (down ? voice.pttDown() : voice.pttUp());
  ui.pttBtn.addEventListener('pointerdown', () => ptt(true));
  ui.pttBtn.addEventListener('pointerup', () => ptt(false));
  ui.pttBtn.addEventListener('pointerleave', () => ptt(false));

  const helpCard = new HelpCard();
  ui.helpBtn.addEventListener('click', (e) => {
    e.stopPropagation(); // or the card's own "tap anywhere" would put it away again
    setPanel(ui, false);
    helpCard.show(availableCommands(listed).map((c) => c.id), true);
  });
  // reveal: gesture on the face, the corner hotspot, the ` key; hide: the close button or Escape
  onRevealGesture(ui.stage, () => setPanel(ui, true), () => store.bool('orbit') === true);
  ui.hotspot.addEventListener('click', () => setPanel(ui, Boolean(ui.panel.hidden)));
  ui.panelClose.addEventListener('click', () => setPanel(ui, false));
  const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  window.addEventListener('keydown', (e) => {
    if (look?.open) {
      if (e.key === 'Escape') look.cancel('declined');
    } else if (e.key === 'Escape' && !ui.panel.hidden) setPanel(ui, false);
    else if (e.key === '`' && !typing(e.target)) {
      e.preventDefault();
      setPanel(ui, Boolean(ui.panel.hidden));
    } else if (e.code === 'Space' && mode() === 'ptt' && !typing(e.target) && !e.repeat) {
      e.preventDefault();
      ptt(true);
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space' && mode() === 'ptt' && !typing(e.target)) ptt(false);
  });

  // camera look-at (src/camera): opt-in from the panel, or ?camera=1 for the installation; denied = pointer gaze
  const camCfg = cameraConfigFrom(params);
  const camera = new CameraGaze(applyCalibration(camCfg.config, loadCalibration(), params));
  const applyCameraConfig = () => {
    const p = store.params();
    const c = applyCalibration(cameraConfigFrom(p).config, loadCalibration(), p);
    camera.setConfig({ hfovDeg: c.hfovDeg, offset: c.offset, flipX: c.flipX, faceWidthM: c.faceWidthM, mouthFps: c.mouthFps, speakerSwitchMs: c.speakerSwitchMs, phraseS: c.phraseS, quietGlance: c.quietGlance, maxYaw: c.maxYaw });
  };
  for (const k of ['camfov', 'camx', 'camy', 'camz', 'camflip', 'camface', 'cammouth', 'spkswitch', 'attnphrase', 'attnquiet', 'attnyaw']) store.on(k, applyCameraConfig);
  // presence hint for the server (src/camera people(); a count only): sent once it has been stable for 1.5 s
  const presenceHint = { sent: 0, seen: 0, since: 0 };
  const tickPresence = (t: number) => {
    const n = camera.status === 'on' ? Math.min(9, camera.people()) : 0;
    if (n !== presenceHint.seen) Object.assign(presenceHint, { seen: n, since: t });
    if (!connected) presenceHint.sent = 0;
    else if (n !== presenceHint.sent && (t - presenceHint.since >= 1.5 || n === 0) && session.send({ type: 'presence', people: n })) presenceHint.sent = n;
  };
  let cameraLooking = false;
  // camera-lit environment (src/camera/env-light.ts): on while the camera is on (v2 shading, not the low tier)
  const envHost = avatar.envHost();
  const camEnv = envHost ? new CameraEnvControl(envHost, camera, cameraEnvConfigFrom(params), avatar.tier) : null;
  // scene presets and debug editor (src/scenedebug/, lazy chunk): the default scene, or ?scene= / ?preset= / ?env=;
  // the editor itself with ?scenedebug=1 or the ?debug=1 panel toggle
  const onRoom = (id: string | null) => {
    room = id;
    dress();
  };
  const sceneHost = { ...avatar.sceneDebugHost(), onRoom, camEnv, settings: store, expressions: avatar.expressions, facePulls: avatar.facePulls, setPose: avatar.setPose };
  let sceneDebug: Promise<import('./scenedebug').SceneDebug> | null = null;
  const openSceneDebug = (panel: boolean) => (sceneDebug ??= import('./scenedebug').then((m) => m.startSceneDebug(sceneHost, avatar.ready, params, panel, preset)));
  const sceneDebugOn = () => store.bool('scenedebug') === true;
  store.on('scenedebug', () => void openSceneDebug(false).then((s) => s.setPanel(sceneDebugOn())));
  // always: it applies the default scene once the head is up (the HDRI loads after the face is on screen)
  void openSceneDebug(sceneDebugOn());
  // the gaze origin is where the eyes are drawn on the physical screen, not the screen centre
  const screenGeometry = () => {
    const cfg = camera.debugView().cfg;
    const pxPerM = cssPxPerMetre(cfg, screen.width, devicePixelRatio);
    const page = avatar.eyesInPage();
    const g = { screenX, screenY, outerWidth, outerHeight, innerWidth, innerHeight, screenWidth: screen.width, screenHeight: screen.height };
    return {
      eyes: eyesOnScreen({ ...g, clientX: page.x, clientY: page.y }, pxPerM),
      left: eyesOnScreen({ ...g, clientX: 0, clientY: page.y }, pxPerM),
      right: eyesOnScreen({ ...g, clientX: innerWidth, clientY: page.y }, pxPerM),
      screen: { width: screen.width / pxPerM, height: screen.height / pxPerM },
    };
  };
  const calibrator = new Calibrator(camera, screenGeometry);
  ui.calibrateBtn.addEventListener('click', async () => {
    toast(ui, 'Look at Owyn\'s eyes and hold still...');
    toast(ui, await calibrator.eyeContact(), 6000);
  });
  // camera debug window + viewport gaze marker: only with ?debug=1, ?camdebug=1 or the panel's explicit toggle
  // camdebug: auto = on with ?debug=1
  // the camera debug window's preview of what would be sent (src/camera/cover-panel.ts), and checks: a FaceCover of its
  // own, the visitor's is in startLooking
  const faceCover = store.bool('vision') ? new FaceCover({ enabled: true, ...PANEL_LIMITS }) : null;
  if (debug && faceCover) Object.assign(window, { __owynCover: faceCover }); // checks
  let camWin: CameraDebugWindow | null = null;
  let gazeMarker: GazeMarker | null = null;
  const camDebugOn = () => (store.bool('camdebug') ?? debug) && camera.status === 'on';
  const syncCamDebug = () => {
    if (camDebugOn() && !camWin) {
      camWin = new CameraDebugWindow(camera, calibrator);
      if (camEnv) camWin.attachEnv(camEnv);
      if (faceCover) camWin.attachCover(faceCover, () => (look?.open ? null : camera.forPicture()), avatar.tier() === 'low' || matchMedia('(pointer: coarse)').matches);
      gazeMarker = new GazeMarker();
      avatar.addOverlay(gazeMarker.group);
    }
    if (camWin) camWin.visible = camDebugOn();
    if (gazeMarker && !camDebugOn()) gazeMarker.group.visible = false;
    ui.cameraDebugLink.hidden = !debug;
    ui.cameraDebugLink.textContent = camera.active ? 'camera: on, turn off' : `camera: ${camera.status}, enable`;
  };
  store.on('camdebug', syncCamDebug);
  ui.cameraDebugLink.addEventListener('click', () => (camera.active ? camera.stop() : void camera.start()));
  // the server picks what he says from this: whether the camera is on, and whether turning it on will need a tap
  const cameraPermission = async () => {
    try {
      return (await navigator.permissions?.query({ name: 'camera' as PermissionName }))?.state === 'granted';
    } catch {
      return false; // some browsers don't know the 'camera' permission name
    }
  };
  function reportCamera() {
    if (!device.camera) return;
    void cameraPermission().then((granted) => session.send({ type: 'camera.state', on: camera.active, granted: granted || camera.status === 'on' }));
  }
  // by voice there is no user gesture, and without one a browser may refuse (or drop) the permission prompt: unless the
  // camera is already granted, one tap on "Allow camera" asks for it
  async function cameraOnByVoice() {
    if (camera.active) return;
    if (await cameraPermission()) return void camera.start();
    ui.cameraOffer.hidden = false;
  }
  const until = async (ok: () => boolean, ms: number, run: number) => {
    for (let waited = 0; !ok(); waited += 100) {
      if (waited >= ms || run !== calibrationRun) return false;
      await new Promise((r) => setTimeout(r, 100));
    }
    return run === calibrationRun;
  };
  // rooms load when first asked for: his line covers the wait, and one that fails leaves things as they were
  let sceneRun = 0;
  // the room as it was before the first one asked for by voice, for "back to normal"
  let home: ReturnType<SceneDebug['runtime']['snapshot']> | null = null;
  type Room = ReturnType<SceneDebug['runtime']['snapshot']>;
  /** fades him out, puts up the room and the clothes it brings, and fades back in; everything is loaded before */
  async function moveTo(runtime: SceneDebug['runtime'], preset: Room, run: number, arrive = () => {}) {
    const clothes = chooseWear(Object.fromEntries(SLOTS.map((k) => [k, store.str(k)])), preset.scene.room ?? null);
    await Promise.all([runtime.preload(preset), avatar.preloadWear(clothes)]);
    if (run !== sceneRun) return;
    await avatar.curtain.cover(async () => {
      if (run !== sceneRun) return;
      arrive();
      await runtime.apply(preset, true);
      await avatar.dressed();
    });
  }
  async function resetAll() {
    voiced.reset();
    honkNow = false;
    voiceDrunk = null;
    clearTimeout(wearOff);
    avatar.setDrunk(drunk());
    store.set('mirror', false);
    avatar.resetView();
    avatar.setFraming(framingOf(framingAsked()));
    applyWind();
    applyLengths(MORPH_S);
    const back = home, run = ++sceneRun;
    home = null;
    if (back) await openSceneDebug(false).then((s) => moveTo(s.runtime, back, run)).catch((err) => console.info('room:', err));
    dress();
  }
  async function changeScene(change: SceneChange) {
    if (change.drunk !== undefined) {
      voiceDrunk = change.drunk;
      clearTimeout(wearOff);
      if (change.drunk) wearOff = window.setTimeout(() => ((voiceDrunk = null), showDrunk()), DRUNK_MS);
      showDrunk();
    }
    if (change.reset) return resetAll();
    voiced.take(change, { wear: wear(), paint: layers(wear().outfit).facepaint, framing: framingOf(framingAsked()) });
    if (change.framing) avatar.setFraming(framingOf(framingAsked()));
    if (change.wind) applyWind();
    // asking for a style again gives a slow device another go at it
    if (change.style) styles.retry();
    if (change.face) avatar.expressions.fire(change.face);
    if (change.honk === 'now' && player.context) {
      honkNow = true;
      honker.load(player.context).catch((err) => console.info('honk unavailable:', err));
    }
    if (change.hair !== undefined || change.beard !== undefined) applyLengths(MORPH_S);
    dress();
    if (!change.room) return;
    const run = ++sceneRun;
    const scene = await openSceneDebug(false);
    const before = scene.runtime.snapshot(), kept = voiced.held.wear;
    home ??= before;
    try {
      const next = presetForRoom(change.room);
      if (!next) throw new Error('no preset');
      await moveTo(scene.runtime, next, run, () => (voiced.held.wear = {}));
    } catch (err) {
      console.info(`room ${change.room}:`, (err as Error)?.message ?? err);
      if (run !== sceneRun) return;
      voiced.held.wear = kept;
      await scene.runtime.apply(before, true).catch(() => {});
      dress();
      // after his line about going there, which the server would otherwise still be answering
      for (let waited = 0; serverBusy && waited < 20_000; waited += 100) await new Promise((r) => setTimeout(r, 100));
      if (run !== sceneRun || !session.send({ type: 'scene.failed' })) return;
      serverBusy = true;
      speechEndAt = 0;
      dispatch({ type: 'textSent' });
    }
  }
  // "look at me": camera on, let him finish asking, a beat, then one checked sample while he looks straight out
  async function calibrateByVoice() {
    const run = ++calibrationRun;
    await cameraOnByVoice();
    // the permission tap may take a while; a refusal or "not now" ends it quietly (the camera help says why)
    if (!(await until(() => camera.status === 'on' || (!camera.active && ui.cameraOffer.hidden !== false), 60_000, run)) || camera.status !== 'on') return;
    if (!(await until(() => !serverBusy && !player.playing, 20_000, run))) return;
    // a camera just opened needs a moment to find the face
    await until(() => camera.tracks().length > 0, 4000, run);
    calibrating = true;
    avatar.lookAt(null);
    await new Promise((r) => setTimeout(r, BEAT_MS));
    if (run !== calibrationRun || camera.status !== 'on') return void (calibrating = false);
    const result = await calibrator.eyeContactChecked();
    calibrating = false;
    if (run !== calibrationRun || !session.send({ type: 'calibration.result', result })) return;
    serverBusy = true;
    speechEndAt = 0;
    dispatch({ type: 'textSent' });
  }
  ui.cameraAllow.addEventListener('click', () => {
    ui.cameraOffer.hidden = true;
    void camera.start();
  });
  ui.cameraDismiss.addEventListener('click', () => (ui.cameraOffer.hidden = true));
  camera.onExpression = (r, flipX) => avatar.mirror.feed(r, flipX);
  const applyMirror = () => {
    camera.mirroring = avatar.mirror.on = store.bool('mirror') === true;
  };
  applyMirror();
  store.on('mirror', () => {
    applyMirror();
    // from the menu or the scene editor this runs in the click; by voice there is no gesture (cameraOnByVoice)
    if (camera.mirroring && !camera.active && navigator.userActivation?.isActive) void camera.start();
  });
  camera.onStatus = (s) => {
    // turning the camera off ends the copying, so turning it on again doesn't resume it
    if (s === 'off') store.set('mirror', false);
    lightCamera();
    if (s === 'on' || s === 'starting') ui.cameraOffer.hidden = true;
    reportCamera();
    ui.cameraToggle.checked = s === 'on' || s === 'starting';
    ui.cameraHelp.hidden = s !== 'denied';
    ui.cameraHelp.textContent = s === 'denied' ? cameraHelp(navigator.userAgent, location.host || 'owyn.ai') + ' Until then Owyn follows your pointer.' : '';
    if (s === 'denied') toast(ui, cameraHelp(navigator.userAgent, location.host || 'owyn.ai'), 9000);
    if (s === 'error') toast(ui, "The camera couldn't start, so Owyn will follow your pointer instead.");
    syncCamDebug();
  };
  ui.cameraToggle.addEventListener('change', () => {
    if (ui.cameraToggle.checked) void camera.start();
    else camera.stop();
  });
  syncCamDebug();
  if (debug) Object.assign(window, { __owynPose: avatar.setPose }); // tools/lipsync/poses.ts
  if (debug) Object.assign(window, { __owynGestures: avatar.gestures, __owynStance: avatar.setStance, __owynContacts: avatar.contacts, __owynCloths: avatar.cloths }); // tools/body/gestures.ts, contacts.ts, scripts/check-cloth.ts
  if (debug) Object.assign(window, { __owynSettings: store }); // headless checks (scripts/check-wind.ts)
  if (debug) Object.assign(window, { __owynStats: avatar.stats, __owynGpu: gpu }); // scripts/check-webgpu.ts
  if (debug) Object.assign(window, { __owynStyles: styles }); // scripts/check-style.ts
  if (debug) Object.assign(window, { __owynCamera: camera, __owynCamEnv: camEnv, __owynMirror: avatar.mirror }); // checks inject face boxes, bench the env
  if (camCfg.autoStart || store.bool('mirror')) void camera.autoStart();

  // problem reports (src/report): the form loads when its section is first opened
  let loadReportForm: (() => Promise<{ fill(words: string, about?: ReportCategory): void } | undefined>) | null = null;
  function offerReports(access: 'on' | 'operator') {
    allowReports(ui);
    listed.reports = access === 'on';
    listCommands(ui, listed);
    let form: Promise<{ fill(words: string, about?: ReportCategory): void } | undefined> | null = null;
    loadReportForm = () =>
      (form ??= import('./report/form')
        .then((m) => m.mountReportForm(ui.reportHost, { operator: access === 'operator', store, app: reportState }))
        .catch(() => {
          form = null;
          toast(ui, "The report form couldn't be loaded. Try again?");
          return undefined;
        }));
    ui.reportSection.addEventListener('toggle', () => void (ui.reportSection.open && loadReportForm!()));
  }
  /** a problem told to Owyn: the page's details for it, or the form with what was said */
  function reportStatus(m: { state: 'open' | 'form'; text?: string }) {
    if (device.kiosk) return;
    if (m.state === 'open') {
      void import('./report/form')
        .then((f) => session.send({ type: 'report.context', context: f.collectContext(reportState()) }))
        .catch((err) => console.info('no details for the report:', err));
      return;
    }
    openReport(m.text);
  }
  /** the report form, open and filled in, for the visitor to read and post */
  function openReport(text?: string, about?: ReportCategory) {
    if (!loadReportForm) return;
    setPanel(ui, true);
    ui.reportSection.open = true;
    void loadReportForm().then((form) => {
      if (text) form?.fill(text, about);
      ui.reportSection.scrollIntoView?.({ block: 'start' });
    });
  }
  const reportState = () => ({ tier: avatar.tier(), fps: String(Math.min(999, Math.round(avatar.stats().fps))), head: wantHead(), scene: room ?? store.str('scene') ?? 'default', outfit: wear().outfit, state, mic: voice.mode, camera: camera.active ? 'on' : 'off', connected: connected ? 'yes' : 'no' });

  function startLooking() {
    allowPictures();
    listed.vision = true;
    listCommands(ui, listed);
    const toYourData = () => location.hash === '#your-data' && showYourData(ui);
    window.addEventListener('hashchange', toYourData);
    // again after closing the panel, when the address already has it
    ui.intro.querySelector('a')!.addEventListener('click', () => showYourData(ui));
    toYourData();
    look = new LookFlow(root, new FaceCover({ enabled: true }), {
      send: (m) => session.send(m),
      live: () => camera.forPicture(),
      busy: () => serverBusy,
      answering() {
        serverBusy = true;
        // timed like a voice turn, from the moment the picture went; that also gives it fillers
        speechEndAt = performance.now();
        metrics.turn = { ...emptyTrace(), speechEnd: speechEndAt, audioEnd: speechEndAt };
        metrics.lastTranscriptMs = metrics.lastFirstAudioMs = metrics.lastFirstSampleMs = metrics.lastFillerMs = metrics.lastEndpointMs = 0;
        metrics.lastTimings = null;
        metrics.lastFiller = '';
        if (!drunk()) fillers.begin(speechEndAt, { voice: true, service });
        fillers.transcript('look');
        ui.caption.textContent = '';
        avatar.expressions.newTurn();
        avatar.gestures.newTurn();
        dispatch({ type: 'textSent' });
      },
      refused() {
        serverBusy = discarding = false;
        fillers.cancel();
        dispatch({ type: 'turnEnd' });
      },
      opened(open) {
        if (open) voice.cancel();
      },
      shutter: () => player.shutter(),
      camera(on) {
        lookCamera = on;
        lightCamera();
      },
      noCamera: (denied) => toast(ui, denied ? cameraHelp(navigator.userAgent, location.host || 'owyn.ai') : "The camera couldn't start, so no picture was taken.", 9000),
      indicate: showPicture,
      say: (text) => toast(ui, text, 6000),
    });
  }

  // attract mode (src/attract): greets people who walk up; ?attract=1, or the panel toggle, with the camera on
  const attractCfg = attractConfigFrom(params);
  let greetBuffers = new Map<string, AudioBuffer>();
  let greetsLoading = false;
  const attract = new AttractController(attractCfg, {
    cameraOn: () => camera.status === 'on',
    tracks: () => camera.tracks(),
    prefer: (id) => camera.preferTrack(id),
    play(clip) {
      const buf = greetBuffers.get(clip.id);
      if (!buf || !player.context) return 0;
      player.playFiller(buf, clip.visemes);
      return buf.duration;
    },
    greetFace: (kind) => avatar.greet(kind),
    setWaiting: (on) => avatar.setWaiting(on),
    state: () => state,
    busy: () => serverBusy || player.playing || !!look?.open,
    // kiosk only (the web never opens the mic by itself)
    openMic: () => {
      if (voice.mode !== 'handsfree') void setMode('handsfree');
    },
  });
  function ensureGreetings() {
    if (!attract.enabled || greetsLoading || !player.context) return;
    greetsLoading = true;
    loadGreetings(player.context).then(
      (g) => {
        attract.setClips(g.clips);
        greetBuffers = g.buffers;
      },
      (err) => {
        greetsLoading = false;
        console.info('greetings unavailable:', err);
      },
    );
  }
  // the kiosk shell allows autoplay (docs/architecture/client.md, Attract mode): no first-run tap needed there
  function kioskStart() {
    if (!attractCfg.kiosk || metrics.started) return;
    const probe = new AudioContext();
    const allowed = probe.state === 'running';
    void probe.close();
    if (allowed) ui.startBtn.click();
  }
  ui.attractToggle.checked = attract.enabled;
  ui.attractToggle.addEventListener('change', () => {
    attract.enabled = ui.attractToggle.checked;
    if (attract.enabled && !camera.active) void camera.start();
    ensureGreetings();
  });
  store.on('attract', () => {
    attract.enabled = ui.attractToggle.checked = store.bool('attract') === true;
    ensureGreetings();
  });
  const applyAttractTuning = () => {
    const c = attractConfigFrom(store.params());
    attract.presence.o = c.presence;
    attract.handoff.o = c.handoff;
  };
  for (const k of ['attractdwell', 'attractcool', 'attracttrackcool', 'attractleave', 'attractminw', 'attractmaxw', 'attractwait', 'attractnudge']) store.on(k, applyAttractTuning);
  if (debug) Object.assign(window, { __owynAttract: attract });

  let perfShown: Promise<{ remove(): void }> | null = null;
  const syncPerf = () => {
    if (store.bool('perf') === true) perfShown ??= import('./perf-overlay').then((m) => m.showPerf({ stats: avatar.stats, onPicture: avatar.onPicture, device: () => `${navigator.userAgent}\nscreen ${screen.width}x${screen.height} @${devicePixelRatio}`, report: { ready: () => !!loadReportForm, open: (text) => openReport(text, 'slow') } }));
    else if (perfShown) void perfShown.then((p) => p.remove()), (perfShown = null);
  };
  store.on('perf', syncPerf);
  syncPerf();

  // gaze follows the pointer, then returns to the viewer (eye contact) after a pause
  let gazeTimer = 0;
  window.addEventListener('pointermove', (e) => {
    if (cameraLooking || avatar.dragging()) return;
    avatar.lookAt(avatar.screenToWorld((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2));
    clearTimeout(gazeTimer);
    gazeTimer = window.setTimeout(() => avatar.lookAt(null), 2500);
  });
  document.documentElement.addEventListener('pointerleave', () => avatar.lookAt(null));
  avatar.lookAt(null);

  let debugAt = 0;
  const lipPlot = debug ? new LipPlot(document.body) : null;
  let plotAt = 0;
  let camDrawAt = 0;
  let eyesAt = 0;
  avatar.onFrame((dt) => {
    player.tick(dt);
    windViz?.update();
    if (state === 'thinking' && fillersOn()) {
      const clip = fillers.tick(performance.now());
      const buf = clip && fillerBuffers.get(clip.id);
      if (clip && buf) {
        player.playFiller(buf, clip.visemes);
        metrics.lastFillerMs ||= Math.round(performance.now() - speechEndAt);
        metrics.turn.fillerAt ||= performance.now();
        metrics.lastFiller = clip.id;
      }
    }
    // the filler is Owyn's voice too: don't let its echo count as the visitor barging in
    voice.ownerSpeaking = state === 'speaking' || player.fillerPlaying || player.effectPlaying;
    const moved = () => serverBusy || state === 'hearing' || state === 'thinking';
    if (honkNow && !serverBusy && !player.playing && player.context) {
      honkNow = false;
      honker.load(player.context).then(
        (buf) => honkLevel() > 0 && (player.playEffect(buf, honkLevel()), avatar.bow()),
        (err) => console.info('honk unavailable:', err),
      );
    }
    if (honker.tick(performance.now() / 1000, player.playing || player.fillerPlaying, moved()) && player.context)
      honker.load(player.context).then(
        (buf) => !moved() && !player.playing && honkWanted() && (player.playEffect(buf, honkLevel()), avatar.bow()),
        (err) => console.info('honk unavailable:', err),
      );
    player.lip.rig = avatar.rig();
    avatar.setVisemes(player.weights(), player.lip.smoothMs, !!player.lip.profile?.flow);
    avatar.setProsody(player.prosody());
    avatar.setSpeech(player.speech());
    fillers.somber = avatar.expressions.tone.smile < 1;
    if (lipPlot) {
      const d = player.debugInfo();
      lipPlot.push(performance.now() / 1000, avatar.mouthDebug(), d.env, `${d.source} t=${d.t.toFixed(2)}s  out ${d.outputLatencyMs}+base ${d.baseLatencyMs}+cfg ${player.lip.latencyMs} ms  ahead ${player.lip.anticipationMs}`);
      if (performance.now() - plotAt > 50) {
        plotAt = performance.now();
        lipPlot.draw();
      }
    }
    attract.tick(performance.now() / 1000);
    tickPresence(performance.now() / 1000);
    if (camera.status === 'on') {
      if (performance.now() - eyesAt > 250) {
        eyesAt = performance.now();
        camera.eyes = screenGeometry().eyes;
      }
      // while calibrating he looks straight out, where the visitor is asked to look
      const target = calibrating ? null : camera.update(state, avatar.screenToWorld(0, 0));
      if (target) avatar.lookAt(target);
      else if (cameraLooking) avatar.lookAt(null);
      cameraLooking = !!target;
      if (gazeMarker && camDebugOn()) {
        const { eyes, lens } = avatar.debugEyes();
        gazeMarker.update(eyes, target, lens);
        document.body.dataset.gazeMarker = gazeMarker.group.visible ? '1' : '0';
      }
    } else cameraLooking = false;
    camEnv?.tick();
    if (camWin?.visible && performance.now() - camDrawAt > 66) {
      camDrawAt = performance.now();
      camWin.draw();
    }
    if (state === 'speaking' && !serverBusy && !player.playing) dispatch({ type: 'playbackDone' });
    if (debug && performance.now() - debugAt > 250) {
      debugAt = performance.now();
      const st = avatar.stats();
      ui.debug.textContent = [
        `state ${state}${serverBusy ? ' (server busy)' : ''}${discarding ? ' (discarding)' : ''}`,
        `fps ${st.fps}  calls ${st.drawCalls}  tris ${st.triangles}  dpr ${st.pixelRatio}`,
        `${st.renderer}  shading ${st.shading}`,
        `head ${st.head}  body ${st.body}  hands ${st.hands}  wear ${st.wear}  cloth ${st.cloth}  morphs ${st.morphs}  cam ${st.camera}`,
        `mic ${voice.mode}  level ${voice.level.toFixed(3)}  thr ${voice.vad.threshold().toFixed(3)}  noise ${voice.vad.noise.toFixed(4)}  hangover ${voice.vad.o.hangoverMs}+${voice.vad.o.extendMs} (extended ${voice.vad.extended})  vad ${voice.vadKind}${voice.vad.lastProb >= 0 ? ` p ${voice.vad.lastProb.toFixed(2)}` : ''}${scorer ? ` (load ${scorer.loadMs} ms, infer ${scorer.inferMs.toFixed(2)}/${scorer.worstMs.toFixed(1)} ms, lag ${Math.round(scorer.lagMs)} ms, stale ${voice.stale}${scorer.error ? ` ${scorer.error}` : ''})` : ''}  lead ${Math.round(player.lead * 1000)}`,
        `last voice turn: transcript ${metrics.lastTranscriptMs} ms, first audio ${metrics.lastFirstAudioMs} ms (from audio.end), filler ${metrics.lastFiller || '-'} ${metrics.lastFillerMs} ms`,
        `from end of speech: ${traceLine(metrics.turn)}`,
        `ttfa ${metrics.lastFirstSampleMs ? metrics.lastEndpointMs + metrics.lastFirstSampleMs : '-'} ms = endpoint ${metrics.lastEndpointMs} + first sample ${metrics.lastFirstSampleMs || '-'}`,
        `server ${timingsLine(metrics.lastTimings)}`,
        `think ${avatar.thinkPhase() ?? '-'}`,
        `stt sent ${metrics.sttSeconds.toFixed(1)} s`,
        cameraDebug(),
        attract.debugLine(performance.now() / 1000),
      ].join('\n');
    }
  });
  /** What an "auto" setting currently resolves to, for its slider. */
  function liveValue(k: string): number | undefined {
    const o = voice.vad.o;
    const cam = camera.debugView().cfg;
    const lip = player.lip as unknown as Record<string, number>;
    const lipKey: Record<string, string> = { lipAhead: 'anticipationMs', lipAttack: 'attackMs', lipRelease: 'releaseMs', lipJaw: 'jaw', lipEnv: 'envelope', lipGain: 'gain', lipSmooth: 'smoothMs', lipLips: 'lips', lipAsym: 'asymmetry', lipVary: 'variation', lipRefine: 'refineMs', lipProsody: 'prosody', lipLatency: 'latencyMs' };
    const m: Record<string, number | undefined> = {
      hangover: o.hangoverMs, extend: o.extendMs, pause: voice.pauseMs, vadprob: o.prob, bargeprob: o.bargeProb, bargems: o.bargeMs, lead: Math.round(player.lead * 1000),
      fillers: fillers.o.shortAfterMs, fillerHint: fillers.o.shortHintMs, fillerLong: fillers.o.longAfterMs,
      camfov: cam.hfovDeg, camx: cam.offset.x, camy: cam.offset.y, camz: cam.offset.z, camface: cam.faceWidthM, camscale: cam.scale, camfps: cam.maxFps,
      attractdwell: attract.presence.o.dwellS, attractcool: attract.presence.o.globalCooldownS, attracttrackcool: attract.presence.o.trackCooldownS, attractleave: attract.presence.o.leaveS, attractminw: attract.presence.o.minW, attractmaxw: attract.presence.o.maxW, attractwait: attract.handoff.o.waitS,
    };
    if (k === 'windstrength' || k === 'winddir' || k === 'windgust') {
      const w = getWind();
      return { windstrength: w.strength, winddir: w.dir, windgust: w.gust }[k];
    }
    return k in lipKey ? lip[lipKey[k]!] : m[k];
  }
  function cameraDebug() {
    const c = camera.stats();
    if (c.status !== 'on') return `camera ${c.status}`;
    return `${camEnv?.debugLine() ?? 'camenv n/a'}\ncamera on  det ${c.fps} fps (every ${c.interval} ms, ${c.ms} ms each)  faces ${c.faces}  target ${c.target}`;
  }
  ui.debug.hidden = !debug;
  const owyn = owynPresetPlayer(avatar.expressions);
  // the Settings menu (src/settings/menu.ts) in the hidden panel; "auto" sliders show the live value
  menu = new SettingsMenu(store, ui.settingsHost, {
    current: (k) => liveValue(k),
    choices: async () => ((await models) ?? [{ name: DEFAULT_MODEL, bytes: 0 }]).map((m) => ({ value: m.name, label: m.bytes ? `${m.name} (${(m.bytes / 1e6).toFixed(1)} MB)` : m.name })),
    actions: {
      view: [{ id: 'reset-view', label: 'Reset view', run: () => avatar.resetView() }],
      debug: [
        ...EXPRESSIONS_LIBRARY.map((e) => ({ id: `expr-${e.id}`, label: e.label, run: () => avatar.expressions.fire(e.id) })),
        { id: 'owyn-take', label: 'Owyn: play the take', run: () => owyn.playTake() },
        { id: 'owyn-stop', label: 'Owyn: stop', run: () => owyn.stop() },
        ...OWYN_PRESETS.map((e) => ({ id: e.id, label: e.label, run: () => owyn.play(e) })),
      ],
    },
  });
  ui.settingsLink.hidden = !debug;
  ui.settingsLink.addEventListener('click', () => {
    setPanel(ui, true);
    ui.settingsSection.open = true;
    ui.settingsSection.scrollIntoView({ block: 'start' });
  });
  refresh();
}

// Wires the session, speech player, voice input, avatar and the hidden UI. Voice-first: after one tap the visitor
// just talks (hands-free); everything else is behind the reveal gestures. ?debug=1 shows state/FPS/VAD, ?clay=1
// renders the head untextured (?clay=skin: only the skin), dev builds only: ?head=<name> loads /models/<name>.glb.
import { lipSyncOptions } from './lipsync';
import { LipPlot } from './lipplot';
import { createAvatar, type AvatarOptions } from './avatar';
import type { SkinFeatures } from './skin';
import { headUrl } from './head';
import { SessionClient } from './session';
import { SpeechPlayer } from './player';
import { Mic } from './mic';
import { VoiceInput, type VoiceMode } from './voice';
import { SileroScorer } from './silero-client';
import { next, type ConvEvent, type ConvState } from './state';
import { loadSettings, onRevealGesture, renderShell, saveSettings, setPanel, toast } from './ui';
import { FillerScheduler, fetchFillers, fillerOptionsFrom, loadFillers } from './fillers';
import { clientConfig } from './guard/config';
import { CameraDebugWindow, CameraEnvControl, CameraGaze, cameraEnvConfigFrom, GazeMarker, Calibrator, applyCalibration, cameraConfigFrom, cameraHelp, cssPxPerMetre, eyesOnScreen, loadCalibration } from './camera';
import { showCameraOn } from './guard';
import { AttractController, attractConfigFrom, loadGreetings } from './attract';
import { MAX_INPUT_CHARS, type ServerMessage, type ServiceState, type TurnTimings } from '../shared/protocol';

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

/** ?skin=v1|v2, ?tier=auto|high|mid|low; debug only: ?tone=agx|aces|neutral and per-feature ?sss=0 ?detail=0 ?ao=0 ?dual=0 ?trans=0 ?shadow=0 ?eyeocc=0 ?eyeedge=0 ?tear=0 ?hairsoft=0 */
function shadingOptions(params: URLSearchParams, debug: boolean): Pick<AvatarOptions, 'skin' | 'tier' | 'features' | 'tone'> {
  const pick = <T extends string>(v: string | null, ok: readonly T[]) => (ok.includes(v as T) ? (v as T) : undefined);
  const out: Pick<AvatarOptions, 'skin' | 'tier' | 'features' | 'tone'> = {
    skin: pick(params.get('skin'), ['v1', 'v2'] as const),
    tier: pick(params.get('tier'), ['auto', 'high', 'mid', 'low'] as const),
  };
  if (debug) {
    out.tone = pick(params.get('tone'), ['agx', 'aces', 'neutral'] as const);
    const features: Partial<SkinFeatures> = {};
    for (const k of ['sss', 'detail', 'ao', 'dual', 'trans', 'shadow', 'eyeocc', 'eyeedge', 'tear', 'hairsoft'] as const) {
      const v = params.get(k);
      if (v === '0' || v === '1') features[k] = v === '1';
    }
    out.features = features;
  }
  return out;
}

export function initApp(root: HTMLElement) {
  const params = new URLSearchParams(location.search);
  const debug = params.has('debug');
  const ui = renderShell(root);
  const settings = loadSettings();
  const clay = params.get('clay');
  const avatar = createAvatar(ui.canvas, {
    clay: clay === 'skin' ? 'skin' : params.has('clay'),
    headUrl: headUrl(params.get('head'), import.meta.env.DEV),
    ...shadingOptions(params, debug),
  });
  const player = new SpeechPlayer();
  player.setVolume(settings.volume);

  const metrics: Metrics = { state: 'intro', started: false, lastTranscriptMs: 0, lastFirstAudioMs: 0, lastFirstSampleMs: 0, lastEndpointMs: 0, lastTimings: null, lastFillerMs: 0, lastFiller: '', sttSeconds: 0, turn: emptyTrace() };
  window.__owyn = metrics;

  const fillerOptions = fillerOptionsFrom(params.get('fillers'));
  const fillers = new FillerScheduler([], fillerOptions ?? undefined);
  let fillerBuffers = new Map<string, AudioBuffer>();
  // fetched now so only decoding is left after the first tap
  const fillerBytes = fillerOptions ? fetchFillers() : null;
  fillerBytes?.catch((err) => console.info('fillers unavailable:', err));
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

  const refresh = () => {
    ui.askBtn.disabled = !connected;
    ui.startBtn.disabled = !connected && !metrics.started;
    ui.pttBtn.hidden = settings.mode !== 'ptt';
  };

  /** Stops whatever Owyn is doing (barge-in, stop button, new typed question). */
  function interrupt() {
    if (serverBusy) {
      session.send({ type: 'interrupt' });
      discarding = true;
    }
    player.stop();
    fillers.cancel();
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
      fillers.begin(speechEndAt, { voice: true, service, speechSeconds: speech });
      if (slowEarly) fillers.slowHint();
      slowEarly = false;
    },
  });
  const session = new SessionClient({
    onStatus(s) {
      connected = s === 'ready';
      if (s !== 'ready') {
        serverBusy = discarding = false;
        fillers.cancel();
        voice.cancel();
        dispatch({ type: 'error' });
      }
      if (s === 'closed') toast(ui, 'Reconnecting...');
      if (s === 'ready') toast(ui, '');
      refresh();
      if (s === 'ready') kioskStart();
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
      if (discarding) {
        if (m.type === 'turn.end') {
          discarding = false;
          serverBusy = false;
        }
        return;
      }
      switch (m.type) {
        case 'transcript.final':
          if (speechEndAt) metrics.lastTranscriptMs = Math.round(performance.now() - metrics.turn.audioEnd);
          if (speechEndAt) metrics.turn.transcript ||= performance.now();
          fillers.transcript(m.text);
          if (m.text) ui.caption.innerHTML = `<span class="you"></span>`;
          ui.caption.querySelector('.you')?.append(m.text);
          break;
        case 'input.endpoint':
          endpointAt = performance.now();
          voice.endpoint();
          break;
        case 'turn.slow':
          if (speechEndAt) metrics.turn.slow ||= performance.now();
          if (fillers.active) {
            if (m.reason === 'tool') fillers.lookupHint();
            else fillers.slowHint();
          }
          else if (voice.listening) slowEarly = true;
          break;
        case 'ui.command':
          fillers.cancel();
          setPanel(ui, m.command === 'reveal');
          break;
        case 'reply.text.delta':
          if (speechEndAt) metrics.turn.firstText ||= performance.now();
          if (!ui.caption.querySelector('.owyn')) ui.caption.append(Object.assign(document.createElement('span'), { className: 'owyn' }));
          ui.caption.querySelector('.owyn')!.append(m.text);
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
  });

  // latency knobs from the server (/api/config `voice`), then ?hangover=<ms> and ?lead=<ms> to try values on a phone
  void clientConfig().then(({ voice: t = {} }) => {
    const num = (k: string) => (params.get(k) !== null && Number.isFinite(Number(params.get(k))) ? Number(params.get(k)) : undefined);
    const vad = voice.vad.o;
    vad.hangoverMs = num('hangover') ?? t.hangoverMs ?? vad.hangoverMs;
    vad.extendMs = num('extend') ?? t.extendMs ?? vad.extendMs;
    vad.minPhraseMs = t.minPhraseMs ?? vad.minPhraseMs;
    vad.tailRatio = t.tailRatio ?? vad.tailRatio;
    voice.pauseMs = num('pause') ?? t.pauseMs ?? voice.pauseMs;
    vad.prob = num('vadprob') ?? t.vadProb ?? vad.prob;
    vad.negProb = t.vadNegProb ?? vad.negProb;
    vad.neuralStartMs = t.vadStartMs ?? vad.neuralStartMs;
    vad.bargeProb = num('bargeprob') ?? t.bargeProb ?? vad.bargeProb;
    vad.bargeMs = num('bargems') ?? t.bargeMs ?? vad.bargeMs;
    vadChoice = vadKindFrom(params.get('vad'), t.vadNeural, avatar.tier());
    if (voice.mode === 'handsfree') applyVad();
    player.lead = (num('lead') ?? t.playerLeadMs ?? player.lead * 1000) / 1000;
    player.lip = lipSyncOptions(t as Partial<Record<string, number>>, debug ? params : null);
    // ?fillers=<ms> (fillerOptionsFrom) wins over the server's value
    if (fillerOptions && !params.get('fillers')) {
      fillers.o = { ...fillers.o, shortAfterMs: t.fillerShortAfterMs ?? fillers.o.shortAfterMs, shortHintMs: t.fillerShortHintMs ?? fillers.o.shortHintMs, longAfterMs: t.fillerLongAfterMs ?? fillers.o.longAfterMs };
    }
  });

  let mic: Mic | null = null;
  // neural VAD (src/silero-client.ts), loaded once hands-free starts; energy until it's ready or if it fails
  let vadChoice: 'silero' | 'energy' = vadKindFrom(params.get('vad'), undefined, avatar.tier());
  let scorer: SileroScorer | null = null;
  function applyVad() {
    if (vadChoice === 'silero') voice.setScorer((scorer ??= new SileroScorer()));
    else voice.setScorer(null);
  }

  async function setMode(mode: VoiceMode) {
    settings.mode = mode;
    saveSettings(settings);
    ui.modeSelect.value = mode;
    refresh();
    if (mode === 'off') {
      voice.setMode('off');
      mic?.stop();
      return;
    }
    try {
      player.unlock();
      mic ??= new Mic(player.context!, (pcm) => voice.frame(pcm));
      await mic.start();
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
    player.unlock();
    if (fillerOptions && player.context) {
      loadFillers(player.context, fillerBytes ?? undefined).then(
        (f) => {
          fillers.setClips(f.clips);
          fillerBuffers = f.buffers;
        },
        (err) => console.info('fillers unavailable:', err),
      );
    }
    ensureGreetings();
    dispatch({ type: 'start' });
    ui.intro.classList.add('gone');
    setTimeout(() => ui.intro.remove(), 900);
    void setMode(settings.mode);
  });

  function ask() {
    const text = ui.input.value.trim().slice(0, MAX_INPUT_CHARS);
    if (!text) return;
    player.unlock(); // within the click/keypress gesture
    if (!metrics.started) ui.startBtn.click();
    interrupt();
    voice.cancel();
    ui.caption.textContent = '';
    ui.log.textContent = '';
    if (session.send({ type: 'text.input', text })) {
      serverBusy = true;
      speechEndAt = 0;
      ui.input.value = '';
      dispatch({ type: 'textSent' });
    }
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
  ui.stopBtn.addEventListener('click', () => {
    voice.cancel();
    interrupt();
  });
  ui.modeSelect.value = settings.mode;
  ui.modeSelect.addEventListener('change', () => void setMode(ui.modeSelect.value as VoiceMode));
  ui.captionsToggle.checked = settings.captions;
  ui.caption.hidden = !settings.captions;
  ui.captionsToggle.addEventListener('change', () => {
    settings.captions = ui.captionsToggle.checked;
    ui.caption.hidden = !settings.captions;
    saveSettings(settings);
  });
  ui.volume.value = String(settings.volume);
  ui.volume.addEventListener('input', () => {
    settings.volume = Number(ui.volume.value);
    player.setVolume(settings.volume);
    saveSettings(settings);
  });
  const ptt = (down: boolean) => (down ? voice.pttDown() : voice.pttUp());
  ui.pttBtn.addEventListener('pointerdown', () => ptt(true));
  ui.pttBtn.addEventListener('pointerup', () => ptt(false));
  ui.pttBtn.addEventListener('pointerleave', () => ptt(false));

  // reveal: gesture on the face, the corner hotspot, the ` key; hide: the close button or Escape
  onRevealGesture(ui.stage, () => setPanel(ui, true));
  ui.hotspot.addEventListener('click', () => setPanel(ui, ui.panel.hidden));
  ui.panelClose.addEventListener('click', () => setPanel(ui, false));
  const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !ui.panel.hidden) setPanel(ui, false);
    else if (e.key === '`' && !typing(e.target)) {
      e.preventDefault();
      setPanel(ui, ui.panel.hidden);
    } else if (e.code === 'Space' && settings.mode === 'ptt' && !typing(e.target) && !e.repeat) {
      e.preventDefault();
      ptt(true);
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space' && settings.mode === 'ptt' && !typing(e.target)) ptt(false);
  });

  // camera look-at (src/camera): opt-in from the panel, or ?camera=1 for the installation; denied = pointer gaze
  const camCfg = cameraConfigFrom(params);
  const camera = new CameraGaze(applyCalibration(camCfg.config, loadCalibration(), params));
  let cameraLooking = false;
  // camera-lit environment (src/camera/env-light.ts): on while the camera is on (v2 shading, not the low tier)
  const envHost = avatar.envHost();
  const camEnv = envHost ? new CameraEnvControl(envHost, camera, cameraEnvConfigFrom(params), avatar.tier) : null;
  // scene debug editor (src/scenedebug/, lazy): ?scenedebug=1 or the ?debug=1 panel toggle; ?scene= / ?preset= apply
  // a preset without the editor (the kiosk)
  const sceneHost = { ...avatar.sceneDebugHost(), camEnv };
  let sceneDebug: Promise<import('./scenedebug').SceneDebug> | null = null;
  const openSceneDebug = (panel: boolean) => (sceneDebug ??= import('./scenedebug').then((m) => m.startSceneDebug(sceneHost, avatar.ready, params, panel)));
  ui.scenedebugRow.hidden = !debug;
  ui.scenedebugToggle.checked = params.get('scenedebug') === '1';
  ui.scenedebugToggle.addEventListener('change', () => void openSceneDebug(false).then((s) => s.setPanel(ui.scenedebugToggle.checked)));
  if (ui.scenedebugToggle.checked || params.has('scene') || params.has('preset')) void openSceneDebug(ui.scenedebugToggle.checked);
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
    };
  };
  const calibrator = new Calibrator(camera, screenGeometry);
  ui.calibrateBtn.addEventListener('click', async () => {
    toast(ui, 'Look at Owyn\'s eyes and hold still...');
    toast(ui, await calibrator.eyeContact(), 6000);
  });
  // camera debug window + viewport gaze marker: only with ?debug=1, ?camdebug=1 or the panel's explicit toggle
  ui.camdebugToggle.checked = debug || params.get('camdebug') === '1';
  let camWin: CameraDebugWindow | null = null;
  let gazeMarker: GazeMarker | null = null;
  const camDebugOn = () => ui.camdebugToggle.checked && camera.status === 'on';
  const syncCamDebug = () => {
    if (camDebugOn() && !camWin) {
      camWin = new CameraDebugWindow(camera, calibrator);
      if (camEnv) camWin.attachEnv(camEnv);
      gazeMarker = new GazeMarker();
      avatar.addOverlay(gazeMarker.group);
    }
    if (camWin) camWin.visible = camDebugOn();
    if (gazeMarker && !camDebugOn()) gazeMarker.group.visible = false;
    ui.cameraDebugLink.hidden = !debug;
    ui.cameraDebugLink.textContent = camera.active ? 'camera: on, turn off' : `camera: ${camera.status}, enable`;
  };
  ui.camdebugToggle.addEventListener('change', syncCamDebug);
  ui.cameraDebugLink.addEventListener('click', () => (camera.active ? camera.stop() : void camera.start()));
  camera.onStatus = (s) => {
    showCameraOn(s === 'on' || s === 'starting');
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
  if (debug) Object.assign(window, { __owynCamera: camera, __owynCamEnv: camEnv }); // checks inject face boxes, bench the env
  if (camCfg.autoStart) void camera.autoStart();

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
    busy: () => serverBusy || player.playing,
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
  if (debug) Object.assign(window, { __owynAttract: attract });

  // gaze follows the pointer, then returns to the viewer (eye contact) after a pause
  let gazeTimer = 0;
  window.addEventListener('pointermove', (e) => {
    if (cameraLooking) return;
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
  avatar.onFrame(() => {
    if (state === 'thinking') {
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
    voice.ownerSpeaking = state === 'speaking' || player.fillerPlaying;
    avatar.setVisemes(player.weights(), player.lip.smoothMs);
    if (lipPlot) {
      const d = player.debugInfo();
      lipPlot.push(performance.now() / 1000, avatar.mouthDebug(), d.env, `${d.source} t=${d.t.toFixed(2)}s  out ${d.outputLatencyMs}+base ${d.baseLatencyMs}+cfg ${player.lip.latencyMs} ms  ahead ${player.lip.anticipationMs}`);
      if (performance.now() - plotAt > 50) {
        plotAt = performance.now();
        lipPlot.draw();
      }
    }
    attract.tick(performance.now() / 1000);
    if (camera.status === 'on') {
      if (performance.now() - eyesAt > 250) {
        eyesAt = performance.now();
        camera.eyes = screenGeometry().eyes;
      }
      const target = camera.update(state, avatar.screenToWorld(0, 0));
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
        `shading ${st.shading}`,
        `head ${st.head}  morphs ${st.morphs}  cam ${st.camera}`,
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
  function cameraDebug() {
    const c = camera.stats();
    if (c.status !== 'on') return `camera ${c.status}`;
    return `${camEnv?.debugLine() ?? 'camenv n/a'}\ncamera on  det ${c.fps} fps (every ${c.interval} ms, ${c.ms} ms each)  faces ${c.faces}  target ${c.target}`;
  }
  ui.debug.hidden = !debug;
  refresh();
}

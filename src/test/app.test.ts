// @vitest-environment jsdom
// The app wiring (src/App.ts) with the 3D avatar, audio devices, socket and camera faked: what a visitor's taps, voice,
// typing and settings changes do, and what the server's messages do to the page. The voice input, settings, fillers,
// attract controller and UI shell are the real ones.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerMessage } from '../../shared/protocol';
import type { SessionEvents } from '../session';
import { traceLine, vadKindFrom } from '../App';

// jsdom plus coverage instrumentation is slow on a busy machine
vi.setConfig({ testTimeout: 30_000 });
const WAIT = { timeout: 10_000 };

const h = vi.hoisted(() => ({
  avatar: null as any,
  player: null as any,
  session: null as any,
  mic: null as any,
  micError: false,
  camera: null as any,
  camDebug: null as any,
  marker: null as any,
  calibrator: null as any,
  env: null as any,
  sceneDebug: null as any,
  windViz: null as any,
  scorer: null as any,
  plot: null as any,
  cover: null as any,
  roomError: false,
}));

vi.mock('../avatar', () => ({
  createAvatar: vi.fn((el: HTMLElement, opts: unknown) => {
    let frame = () => {};
    const expressions = {
      setAutomatic: vi.fn(), setLiveliness: vi.fn(), joke: vi.fn(), force: vi.fn(), interrupt: vi.fn(), visitorSaid: vi.fn(), visitorMood: vi.fn(), replyDelta: vi.fn(), newTurn: vi.fn(), fire: vi.fn(),
      player: { reducedMotion: false },
      tone: { smile: 1 },
    };
    h.avatar = {
      el, opts, expressions,
      frame: () => frame(),
      onFrame: (f: () => void) => (frame = f),
      ready: Promise.resolve(),
      setState: vi.fn(), setOrbit: vi.fn(), setSpin: vi.fn(), setParallax: vi.fn(), setWear: vi.fn(), setLayers: vi.fn(), loadHead: vi.fn(async () => {}), viewDebug: vi.fn(() => ({ orbit: false })),
      addOverlay: vi.fn(), debugEyes: vi.fn(() => ({ eyes: [], lens: {} })), tier: vi.fn(() => 'high'), lookAt: vi.fn(), dragging: vi.fn(() => false),
      screenToWorld: vi.fn((x: number, y: number) => ({ x, y, z: 0 })), rig: vi.fn(() => ({})), setVisemes: vi.fn(), setProsody: vi.fn(), setSpeech: vi.fn(), setDrunk: vi.fn(), setFraming: vi.fn(), setAnimation: vi.fn(), setStance: vi.fn(), setCloth: vi.fn(), cloths: vi.fn(() => []), setScreenHeight: vi.fn(), bow: vi.fn(), gestures: { say: vi.fn(), newTurn: vi.fn() },
      mouthDebug: vi.fn(() => ({})), stats: vi.fn(() => ({ fps: 60, drawCalls: 1, triangles: 2, pixelRatio: 1, tiers: ['0.1 s mid: first choice'], shading: 'v2', head: 'glb', morphs: 3, camera: 'x' })),
      thinkPhase: vi.fn(() => null), greet: vi.fn(), setWaiting: vi.fn(), resetView: vi.fn(), envHost: vi.fn(() => ({})), sceneDebugHost: vi.fn(() => ({})),
      curtain: { cover: vi.fn(async (swap: () => unknown) => swap()) }, dressed: vi.fn(async () => {}), preloadWear: vi.fn(async () => {}),
      mirror: { on: false, feed: vi.fn() }, facePulls: {}, setPose: vi.fn(), eyesInPage: vi.fn(() => ({ x: 100, y: 100 })),
      styleHost: vi.fn(() => ({ renderer: {}, tier: () => 'high', fps: () => 60, reducedMotion: () => false, mask: vi.fn(), onDrawn: vi.fn(), holdTier: vi.fn() })),
    };
    return h.avatar;
  }),
}));

vi.mock('../player', () => ({
  SpeechPlayer: class {
    playing = false;
    fillerPlaying = false;
    firstSampleDelayMs = 40;
    lead = 0.08;
    shutter = vi.fn();
    lip: any = { smoothMs: 10, latencyMs: 0, anticipationMs: 0, profile: null };
    context: any = null;
    unlock = vi.fn(() => {
      this.context ??= { decodeAudioData: (_d: ArrayBuffer, ok?: (b: unknown) => void) => (ok?.({ duration: 0.5 }), Promise.resolve({ duration: 0.5 })) };
    });
    setVolume = vi.fn();
    stop = vi.fn(() => (this.playing = false));
    stopFiller = vi.fn();
    playEffect = vi.fn();
    effectPlaying = false;
    begin = vi.fn();
    addAudio = vi.fn();
    addVisemes = vi.fn();
    playFiller = vi.fn();
    weights = vi.fn(() => ({}));
    prosody = vi.fn(() => ({ brow: 0, nod: 0 }));
    speech = vi.fn(() => null);
    debugInfo = vi.fn(() => ({ t: 0, env: null, outputLatencyMs: 0, baseLatencyMs: 0, source: 'none' }));
    constructor() {
      h.player = this;
    }
  },
}));

vi.mock('../session', () => ({
  SessionClient: class {
    sent: any[] = [];
    audio: ArrayBuffer[] = [];
    online = true;
    wake = vi.fn();
    constructor(public ev: SessionEvents, _url?: string, public vision?: boolean, public device?: unknown) {
      h.session = this;
    }
    send(m: unknown) {
      if (!this.online) return false;
      this.sent.push(m);
      return true;
    }
    sendAudio(a: ArrayBuffer) {
      this.audio.push(a);
      return true;
    }
  },
}));

vi.mock('../mic', () => ({
  Mic: class {
    start = vi.fn(async () => {
      if (h.micError) throw new Error('denied');
    });
    stop = vi.fn();
    constructor(_ctx: unknown, public onFrame: (p: Int16Array) => void) {
      h.mic = this;
    }
  },
}));

vi.mock('../silero-client', () => ({
  SileroScorer: class {
    ready = false;
    failed = false;
    onScore = null;
    loadMs = 5;
    inferMs = 1;
    worstMs = 2;
    lagMs = 3;
    error = 'boom';
    feed = vi.fn();
    reset = vi.fn();
    constructor() {
      h.scorer = this;
    }
  },
}));

vi.mock('../lipplot', () => ({
  LipPlot: class {
    push = vi.fn();
    draw = vi.fn();
    constructor() {
      h.plot = this;
    }
  },
}));

vi.mock('../windviz', () => ({
  createWindViz: vi.fn(() => (h.windViz = { setVisible: vi.fn(), update: vi.fn() })),
}));

vi.mock('../scenedebug', () => ({
  startSceneDebug: vi.fn(async (host: any) => {
    const runtime = {
      snapshot: vi.fn(() => ({ name: 'before', scene: {} })),
      preload: vi.fn(async () => {}),
      apply: vi.fn(async (p: any) => {
        if (h.roomError && p.name !== 'before') throw new Error('no room files');
        host.onRoom(p.scene?.room ?? null);
      }),
    };
    return (h.sceneDebug = { setPanel: vi.fn(), runtime });
  }),
}));

vi.mock('../vision', async (actual) => ({
  ...(await actual<typeof import('../vision')>()),
  FaceCover: class {
    state = 'idle';
    load = vi.fn(async () => void (this.state = 'ready'));
    take = vi.fn(async () => ({ url: 'blob:x/1', areas: [{}], discard: vi.fn(), approve: () => new Uint8Array([1, 2, 3]) }));
    constructor() {
      h.cover = this;
    }
  },
}));

vi.mock('../camera', async (actual) => {
  const real = await actual<typeof import('../camera')>();
  return {
    ...real,
    CameraGaze: class {
      status = 'off';
      active = false;
      eyes: unknown = null;
      onStatus: (s: string) => void = () => {};
      faces: any[] = [];
      target: unknown = null;
      setConfig = vi.fn();
      preferTrack = vi.fn();
      forPicture = vi.fn(() => (this.status === 'on' ? { video: {}, recent: [] } : null));
      tracks = () => this.faces;
      people = () => this.faces.length;
      update = vi.fn(() => this.target);
      stats = () => ({ status: this.status, fps: 10, interval: 100, ms: 5, faces: this.faces.length, target: 'x' });
      debugView = () => ({ cfg: this.cfg });
      become(s: string) {
        this.status = s;
        this.active = s === 'on';
        this.onStatus(s);
      }
      start = vi.fn(async () => this.become('on'));
      stop = vi.fn(() => this.become('off'));
      autoStart = vi.fn(async () => this.become('on'));
      constructor(public cfg: any) {
        h.camera = this;
      }
    },
    CameraDebugWindow: class {
      visible = false;
      attachEnv = vi.fn();
      attachCover = vi.fn();
      draw = vi.fn();
      constructor() {
        h.camDebug = this;
      }
    },
    GazeMarker: class {
      group = { visible: true };
      update = vi.fn();
      constructor() {
        h.marker = this;
      }
    },
    Calibrator: class {
      eyeContact = vi.fn(async () => 'calibrated');
      eyeContactChecked = vi.fn(async () => 'ok');
      constructor(_c: unknown, public geometry: () => unknown) {
        h.calibrator = this;
      }
    },
    CameraEnvControl: class {
      tick = vi.fn();
      debugLine = () => 'camenv on';
      constructor() {
        h.env = this;
      }
    },
  };
});

const clip = (id: string, kind: string) => ({ id, text: id, kind, early: true, file: `${id}.mp3`, bytes: 1, duration: 0.2, visemes: [], hash: id });
const MANIFEST = {
  clips: [clip('hmm', 'short'), clip('second', 'long')],
  greetings: [{ id: 'hi', text: 'hi', audience: 'any', file: 'hi.mp3', bytes: 1, duration: 0.5, visemes: [], hash: 'hi' }, { id: 'nudge', text: 'n', audience: 'nudge', file: 'n.mp3', bytes: 1, duration: 0.5, visemes: [], hash: 'n' }],
};

let now = 1000;
let voiceConfig: Record<string, unknown> | undefined;
let visionOn = false;
let reportsOn = false;
let manifestOk = true;
let models: unknown = [{ name: 'other', bytes: 2_000_000 }];
let listeners: Array<[EventTarget, string, any, any]> = [];
let coarse = false;
let reducedQuery: any;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(console, 'info').mockImplementation(() => {});
  Object.assign(h, { camDebug: null, marker: null, env: null, windViz: null, scorer: null, plot: null, sceneDebug: null, mic: null, micError: false, roomError: false });
  voiceConfig = undefined;
  visionOn = false;
  manifestOk = true;
  coarse = false;
  localStorage.clear();
  document.body.innerHTML = '';
  document.body.className = '';
  delete document.body.dataset.state;
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('matchMedia', (q: string) => {
    const m = { matches: q.includes('pointer') ? coarse : false, addEventListener: vi.fn() };
    if (q.includes('reduced-motion')) reducedQuery = m;
    return m;
  });
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/api/config') return Response.json({ turnstileSiteKey: null, voice: voiceConfig, ...(visionOn ? { vision: true } : {}), ...(reportsOn ? { reports: 'on' } : {}) });
    if (url === '/api/models') return Response.json({ models });
    if (url.endsWith('manifest.json')) return manifestOk ? Response.json(MANIFEST) : new Response('', { status: 500 });
    return new Response(new Uint8Array(4));
  });
  // each test builds a new app on the same window: take its global listeners down afterwards
  for (const target of [window, document.documentElement]) {
    const add = target.addEventListener.bind(target);
    vi.spyOn(target, 'addEventListener').mockImplementation((type: string, fn: any, o?: any) => {
      listeners.push([target, type, fn, o]);
      add(type, fn, o);
    });
  }
});

afterEach(() => {
  for (const [t, type, fn, o] of listeners) t.removeEventListener(type, fn, o);
  listeners = [];
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** automatic expressions are off unless a test asks: with them on, every session asks for joke marks */
async function start(query = '', expressions = false) {
  history.replaceState(null, '', `/${query}`);
  if (!expressions) history.replaceState(null, '', `/${query}${query ? '&' : '?'}expressions=0`);
  const root = document.createElement('div');
  document.body.append(root);
  const app = await import('../App');
  const { settings } = await import('../settings');
  app.initApp(root);
  await tick();
  return { store: settings() };
}

const server = (m: ServerMessage) => h.session.ev.onMessage(m);
const ready = () => h.session.ev.onStatus('ready');
const sentTypes = () => h.session.sent.map((m: any) => m.type);
const state = () => window.__owyn!.state;
const frame = async (ms = 20) => {
  now += ms;
  h.avatar.frame();
  await tick();
};
/** the first tap, connected, mic running */
async function begin(query = '') {
  const app = await start(query);
  ready();
  $('start-btn').click();
  await tick();
  return app;
}
/** resolves once the filler clips are decoded (call before the app starts) */
async function fillersLoaded() {
  const { FillerScheduler } = await import('../fillers');
  const set = vi.spyOn(FillerScheduler.prototype, 'setClips');
  return () => vi.waitFor(() => expect(set).toHaveBeenCalled(), WAIT);
}
const LOUD = () => new Int16Array(320).fill(8000);
const QUIET = () => new Int16Array(320);
function speak(frames: number, make = LOUD) {
  for (let i = 0; i < frames; i++) {
    now += 20;
    h.mic.onFrame(make());
  }
}
/** a whole hands-free utterance, ending in audio.end */
function utterance() {
  speak(30);
  speak(60, QUIET);
}
const key = (k: string, init: KeyboardEventInit = {}, target: EventTarget = window, type = 'keydown') => {
  const e = new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
};
const change = (el: HTMLInputElement | HTMLSelectElement, value: string | boolean, type = 'change') => {
  if (typeof value === 'boolean') (el as HTMLInputElement).checked = value;
  else el.value = value;
  el.dispatchEvent(new Event(type, { bubbles: true }));
};
function typed(text: string) {
  $<HTMLTextAreaElement>('user-input').value = text;
  $('ask-form').dispatchEvent(new Event('submit', { cancelable: true }));
}

describe('helpers', () => {
  it('writes the trace from the end of speech', () => {
    const t = { speechEnd: 0, pause: 0, thinking: 0, audioEnd: 0, endpoint: 0, slow: 0, transcript: 0, firstText: 0, audioStart: 0, firstSample: 0, fillerAt: 0 };
    expect(traceLine(t)).toBe('-');
    expect(traceLine({ ...t, speechEnd: 100, pause: 260.4, firstSample: 900 })).toBe('pause 160  firstSample 800');
  });
  it('picks the speech detector: URL, then the server, then the device tier', () => {
    expect(vadKindFrom('energy', 1, 'high')).toBe('energy');
    expect(vadKindFrom('silero', 0, 'low')).toBe('silero');
    expect(vadKindFrom(null, 0, 'high')).toBe('energy');
    expect(vadKindFrom(null, undefined, 'low')).toBe('energy');
    expect(vadKindFrom(null, 1, 'mid')).toBe('silero');
  });
});

describe('startup', () => {
  it.each([['', undefined], ['?debug=1&vision=0', undefined], ['?debug=1', 'idle']])('has face covering only with the setting on and ?debug=1: %s', async (query, state) => {
    const w = window as unknown as { __owynCover?: { state: string } };
    Reflect.deleteProperty(window, '__owynCover');
    await start(query);
    expect(w.__owynCover?.state).toBe(state);
  });

  it.each([
    ['?debug=1&vision=0', 0],
    ['?debug=1', 1],
  ])('gives the camera debug window the covered picture preview with vision on: %s', async (query, calls) => {
    await start(query);
    h.camera.become('on');
    expect(h.camDebug.attachCover).toHaveBeenCalledTimes(calls);
    if (!calls) return;
    const [cover, source, slow] = h.camDebug.attachCover.mock.calls[0];
    expect(cover.state).toBe('idle');
    h.camera.forPicture = () => null;
    expect(source()).toBeNull();
    expect(slow).toBe(false);
  });

  it('asks for joke marks while expressions are on, and passes a joke to the face', async () => {
    const { store } = await start('', true);
    ready();
    await vi.waitFor(() => expect(h.session.sent).toContainEqual({ type: 'scene', outfit: 'tshirt', jokes: true }), WAIT);
    server({ type: 'turn.end', reason: 'complete', joke: true });
    expect(h.avatar.expressions.joke).toHaveBeenCalled();
    store.set('liveliness', 'calm');
    expect(h.avatar.expressions.setLiveliness).toHaveBeenLastCalledWith('calm');
    server({ type: 'transcript.partial', text: 'what' });
    expect(h.avatar.expressions.visitorSaid).toHaveBeenLastCalledWith('what');
  });

  it('renders the shell with defaults: no debug overlay, captions hidden, buttons waiting for the server', async () => {
    await start('', true);
    expect($<HTMLButtonElement>('start-btn').disabled).toBe(true);
    expect($<HTMLButtonElement>('ask-btn').disabled).toBe(true);
    expect($('debug').hidden).toBe(true);
    expect($('caption').hidden).toBe(true);
    expect($('settings-link').hidden).toBe(true);
    expect(h.avatar.opts).toMatchObject({ clay: false, headUrl: '/models/head.glb', skin: 'v2', tier: 'auto' });
    expect(h.avatar.expressions.setAutomatic).toHaveBeenCalledWith(true);
    ready();
    expect($<HTMLButtonElement>('start-btn').disabled).toBe(false);
  });

  it('passes URL settings to the avatar and resolves ?head= against the server list', async () => {
    await start('?debug=1&head=other&clay=skin&tone=aces&sss=0&mic=ptt&motion=reduce&volume=0.5');
    expect(h.avatar.opts).toMatchObject({ clay: 'skin', tone: 'aces', features: { sss: false } });
    expect(await h.avatar.opts.headUrl).toBe('/models/other.glb');
    expect(h.avatar.expressions.player.reducedMotion).toBe(true);
    expect(document.documentElement.classList.contains('reduce-motion')).toBe(true);
    expect(h.player.setVolume).toHaveBeenCalledWith(0.5);
    expect($('ptt-btn').hidden).toBe(false);
    expect((window as any).__owynSettings).toBeDefined();
    expect((window as any).__owynView()).toEqual({ orbit: false });
  });

  it('applies view, motion and expression settings live', async () => {
    const { store } = await start('?clay=1&debug=1');
    expect(h.avatar.opts.clay).toBe(true);
    store.set('orbit', true);
    store.set('spin', 30);
    expect(h.avatar.setOrbit).toHaveBeenLastCalledWith(true);
    expect(h.avatar.setSpin).toHaveBeenLastCalledWith(30);
    store.set('expressions', true);
    expect(h.avatar.expressions.setAutomatic).toHaveBeenLastCalledWith(true);
    store.set('expr', 'warm');
    expect(h.avatar.expressions.force).toHaveBeenLastCalledWith('warm');
    store.set('motion', 'full');
    expect(h.avatar.expressions.player.reducedMotion).toBe(false);
    reducedQuery.matches = true;
    store.set('motion', null);
    expect(h.avatar.expressions.player.reducedMotion).toBe(true);
    expect(h.avatar.setParallax).toHaveBeenLastCalledWith(false);
    store.set('motion', 'full');
    expect(h.avatar.setParallax).toHaveBeenLastCalledWith(true);
    store.set('parallax', false);
    expect(h.avatar.setParallax).toHaveBeenLastCalledWith(false);
    store.set('motion', null);
    store.set('captions', true);
    expect($('caption').hidden).toBe(false);
  });

  it('loads another head live and says so when it cannot', async () => {
    const { store } = await start();
    store.set('head', 'other');
    await tick();
    expect(h.avatar.loadHead).toHaveBeenLastCalledWith('/models/other.glb');
    h.avatar.loadHead.mockRejectedValueOnce(new Error('404'));
    store.set('head', 'head');
    await tick();
    expect($('toast').textContent).toContain("couldn't be loaded (404)");
  });

  it('sets the wind from the preset and sliders; a slider moved while off switches to custom', async () => {
    const { store } = await start('?debug=1');
    const { getWind } = await import('../hair');
    expect(getWind().strength).toBe(0);
    store.set('windstrength', 0.7);
    expect(store.str('wind')).toBe('custom');
    expect(getWind().strength).toBeCloseTo(0.7);
    store.set('winddir', 90);
    expect(getWind().dir).toBe(90);
    store.set('wind', 'off');
    expect(getWind().strength).toBe(0);
    store.set('browLength', 1.4);
  });

  it('shows the wind overlay with the debug overlay, and hides it on request', async () => {
    const { store } = await start('?debug=1');
    await vi.waitFor(() => expect(h.windViz).not.toBeNull(), WAIT);
    expect(h.windViz.setVisible).toHaveBeenLastCalledWith(true);
    expect((window as any).__owynWind).toBe(h.windViz);
    await frame();
    expect(h.windViz.update).toHaveBeenCalled();
    store.set('windviz', false);
    await tick();
    expect(h.windViz.setVisible).toHaveBeenLastCalledWith(false);
  });

  it('tells the server what he wears and which room he is in, by id', async () => {
    const { store } = await begin('?scene=study');
    await vi.waitFor(() => expect(h.session.sent).toContainEqual({ type: 'scene', outfit: 'suit', scene: 'study' }), WAIT);
    h.session.sent.length = 0;
    h.session.ev.onStatus('ready'); // a new session after a reconnect
    expect(h.session.sent).toContainEqual({ type: 'scene', outfit: 'suit', scene: 'study' });
    h.session.sent.length = 0;
    store.set('outfit', 'casual');
    expect(h.session.sent).toEqual([{ type: 'scene', outfit: 'casual', scene: 'study' }]);
  });

  it('opens the scene editor from the URL or the setting', async () => {
    const { startSceneDebug } = await import('../scenedebug');
    const { store } = await start('?debug=1&scene=window');
    await vi.waitFor(() => expect(startSceneDebug).toHaveBeenCalledTimes(1), WAIT);
    expect(vi.mocked(startSceneDebug).mock.calls[0]![3]).toBe(false);
    store.set('scenedebug', true);
    await vi.waitFor(() => expect(h.sceneDebug.setPanel).toHaveBeenCalledWith(true), WAIT);
  });
});

describe('first tap and the microphone', () => {
  it('unlocks audio, hides the intro and starts hands-free once', async () => {
    await begin();
    expect(state()).toBe('idle');
    expect(document.body.dataset.state).toBe('idle');
    expect(h.player.unlock).toHaveBeenCalled();
    expect(h.mic.start).toHaveBeenCalledTimes(1);
    expect(h.scorer).not.toBeNull();
    $('start-btn').click();
    expect(h.mic.start).toHaveBeenCalledTimes(1);
    await tick(900);
    expect($('intro')).toBeNull();
  });

  it('falls back to typing when the microphone is refused', async () => {
    h.micError = true;
    await begin();
    expect($<HTMLSelectElement>('mode-select').value).toBe('off');
    expect($('toast').textContent).toContain('No microphone');
    expect($('panel').hidden).toBe(false);
  });

  it('follows the mode setting and the panel select', async () => {
    const { store } = await begin('?vad=energy');
    expect(h.scorer).toBeNull();
    change($<HTMLSelectElement>('mode-select'), 'off');
    await tick();
    expect(h.mic.stop).toHaveBeenCalled();
    expect(store.str('mode')).toBe('off');
    store.set('mode', 'ptt');
    await tick();
    expect($('ptt-btn').hidden).toBe(false);
    expect($<HTMLSelectElement>('mode-select').value).toBe('ptt');
  });

  it('records a setting change before the first tap without opening the mic', async () => {
    const { store } = await start();
    store.set('mode', 'ptt');
    expect($<HTMLSelectElement>('mode-select').value).toBe('ptt');
    expect(h.mic).toBeNull();
  });

  it('push to talk: the button and space bar send one utterance each', async () => {
    await begin('?mic=ptt');
    const btn = $('ptt-btn');
    btn.dispatchEvent(new Event('pointerdown'));
    expect(h.session.sent[0]).toEqual({ type: 'audio.mode', mode: 'ptt' });
    speak(20);
    btn.dispatchEvent(new Event('pointerup'));
    expect(sentTypes()).toContain('audio.end');
    expect(state()).toBe('thinking');
    server({ type: 'turn.end', reason: 'complete' });
    h.session.sent = [];
    expect(key(' ', { code: 'Space' }).defaultPrevented).toBe(true);
    speak(20);
    key(' ', { code: 'Space' }, window, 'keyup');
    expect(sentTypes()).toEqual(['audio.mode', 'audio.end']);
    // typing a space, or a repeat, is not talking
    h.session.sent = [];
    key(' ', { code: 'Space' }, $('user-input'));
    key(' ', { code: 'Space', repeat: true });
    btn.dispatchEvent(new Event('pointerleave'));
    expect(h.session.sent).toEqual([]);
  });

  it('asks the visitor to repeat when the utterance cannot be sent', async () => {
    await begin('?mic=ptt');
    $('ptt-btn').dispatchEvent(new Event('pointerdown'));
    speak(20);
    h.session.online = false;
    $('ptt-btn').dispatchEvent(new Event('pointerup'));
    expect($('toast').textContent).toContain('say that again');
    expect(state()).toBe('idle');
  });

  it('wakes a paused session when the visitor starts talking', async () => {
    await begin('?vad=energy');
    h.session.ev.onStatus('closed');
    speak(15);
    expect(h.session.wake).toHaveBeenCalled();
  });
});

describe('a voice turn', () => {
  it('shows the heard reaction, takes it back if they go on, and times the reply', async () => {
    await begin('?vad=energy&captions=1&debug=1');
    speak(30);
    expect(state()).toBe('hearing');
    expect(h.session.audio.length).toBeGreaterThan(0);
    speak(10, QUIET);
    expect(state()).toBe('thinking'); // provisional
    speak(10);
    expect(state()).toBe('hearing');
    speak(60, QUIET);
    expect(sentTypes()).toContain('audio.end');
    expect(state()).toBe('thinking');
    const m = window.__owyn!;
    expect(m.turn.speechEnd).toBeGreaterThan(0);
    expect(m.turn.pause).toBeGreaterThan(0);
    expect(m.sttSeconds).toBeGreaterThan(0);

    now += 100;
    server({ type: 'transcript.final', text: 'how are you' });
    server({ type: 'mood', mood: 'happy' as never });
    server({ type: 'reply.text.delta', text: 'Fine, ' });
    server({ type: 'reply.text.delta', text: 'thanks.' });
    expect($('caption').querySelector('.you')!.textContent).toBe('how are you');
    expect($('caption').querySelector('.owyn')!.textContent).toBe('Fine, thanks.');
    expect(m.lastTranscriptMs).toBeGreaterThanOrEqual(100);
    expect(h.avatar.expressions.visitorSaid).toHaveBeenCalledWith('how are you');
    expect(h.avatar.expressions.visitorMood).toHaveBeenCalledWith('happy');
    expect(h.avatar.expressions.replyDelta).toHaveBeenCalledWith('thanks.');

    server({ type: 'audio.start', mimeType: 'audio/pcm', sampleRate: 16000 });
    server({ type: 'visemes', items: [] });
    now += 200;
    h.session.ev.onAudio(new ArrayBuffer(4));
    h.session.ev.onAudio(new ArrayBuffer(4));
    expect(h.player.begin).toHaveBeenCalledWith(16000);
    expect(h.player.addVisemes).toHaveBeenCalled();
    expect(h.player.addAudio).toHaveBeenCalledTimes(2);
    expect(state()).toBe('speaking');
    expect(m.lastFirstSampleMs).toBe(m.lastFirstAudioMs + 40);

    h.player.playing = true;
    server({ type: 'turn.end', reason: 'complete', timings: { stt: 120, firstAudio: 900 } as never });
    await frame(300);
    expect(state()).toBe('speaking'); // playback ends it, not the server
    const debug = $('debug').textContent!;
    expect(debug).toContain('state speaking');
    expect(debug).toContain('server stt 120  firstAudio 900');
    expect(debug).toContain('camera off');
    expect(h.plot.push).toHaveBeenCalled();
    expect(h.plot.draw).toHaveBeenCalled();
    h.player.playing = false;
    await frame(300);
    expect(state()).toBe('idle');
  });

  it('a new utterance while Owyn talks barges in and drops the rest of the old turn', async () => {
    await begin('?vad=energy');
    utterance();
    server({ type: 'audio.start', mimeType: 'audio/pcm', sampleRate: 16000 });
    h.player.playing = true;
    h.session.sent = [];
    speak(40);
    expect(sentTypes()).toContain('interrupt');
    expect(h.player.stop).toHaveBeenCalled();
    expect(h.avatar.expressions.interrupt).toHaveBeenCalled();
    h.player.addAudio.mockClear();
    h.session.ev.onAudio(new ArrayBuffer(4));
    server({ type: 'reply.text.delta', text: 'stale' });
    expect(h.player.addAudio).not.toHaveBeenCalled();
    expect($('caption').textContent).toBe('');
    server({ type: 'turn.end', reason: 'interrupted' });
    server({ type: 'reply.text.delta', text: 'fresh' });
    expect($('caption').textContent).toBe('fresh');
  });

  it("acknowledges the server's end of turn with audio.end", async () => {
    await begin('?vad=energy');
    speak(30);
    server({ type: 'input.endpoint' });
    expect(sentTypes()).toContain('audio.end');
    expect(window.__owyn!.turn.endpoint).toBe(now);
  });

  it('cancels a false start', async () => {
    await begin('?vad=energy');
    speak(8);
    speak(80, QUIET);
    expect(sentTypes()).toContain('audio.cancel');
    expect(state()).toBe('idle');
  });

  it('plays fillers while the reply is late, sooner once the server says it is slow', async () => {
    const loaded = await fillersLoaded();
    await begin('?vad=energy&debug=1');
    await loaded();
    utterance();
    server({ type: 'turn.slow', reason: 'pending' });
    server({ type: 'transcript.final', text: 'hello' });
    await frame(800);
    expect(h.player.playFiller).toHaveBeenCalledTimes(1);
    expect(window.__owyn!.lastFiller).toBe('hmm');
    expect(window.__owyn!.lastFillerMs).toBeGreaterThanOrEqual(750);
    expect(window.__owyn!.turn.slow).toBeGreaterThan(0);
    server({ type: 'turn.slow', reason: 'tool' });
  });

  it('remembers a slow hint that arrives while the visitor is still talking', async () => {
    const loaded = await fillersLoaded();
    await begin('?vad=energy');
    await loaded();
    speak(30);
    server({ type: 'turn.slow', reason: 'pending' });
    speak(60, QUIET);
    server({ type: 'transcript.final', text: 'hello' });
    await frame(800);
    expect(h.player.playFiller).toHaveBeenCalled();
  });

  it('plays no fillers when they are off', async () => {
    await begin('?vad=energy&fillers=0');
    utterance();
    server({ type: 'transcript.final', text: 'hello' });
    await frame(3000);
    expect(h.player.playFiller).not.toHaveBeenCalled();
  });

  it('plays no fillers when the service is degraded', async () => {
    const loaded = await fillersLoaded();
    await begin('?vad=energy');
    await loaded();
    server({ type: 'service.status', state: 'text_only' });
    utterance();
    server({ type: 'transcript.final', text: 'hello' });
    await frame(3000);
    expect(h.player.playFiller).not.toHaveBeenCalled();
  });

  it('carries on without fillers when they cannot be fetched', async () => {
    manifestOk = false;
    await begin('?vad=energy');
    await vi.waitFor(() => expect(console.info).toHaveBeenCalledWith('fillers unavailable:', expect.anything()), WAIT);
    utterance();
    await frame(3000);
    expect(h.player.playFiller).not.toHaveBeenCalled();
  });
});

describe('typed input and the stop button', () => {
  it('sends trimmed text once, unlocking audio and dismissing the intro itself', async () => {
    await start('?mic=off');
    ready();
    typed('   ');
    expect(h.session.sent).toEqual([]);
    typed('  hello  ');
    expect(h.session.sent).toEqual([{ type: 'text.input', text: 'hello' }]);
    expect($<HTMLTextAreaElement>('user-input').value).toBe('');
    expect(state()).toBe('thinking');
    expect(window.__owyn!.started).toBe(true);
    expect(h.avatar.expressions.newTurn).toHaveBeenCalled();
  });

  it('Enter sends, Shift+Enter is a new line', async () => {
    await begin('?mic=off');
    const input = $<HTMLTextAreaElement>('user-input');
    input.value = 'hi';
    expect(key('Enter', { shiftKey: true }, input).defaultPrevented).toBe(false);
    expect(h.session.sent).toEqual([]);
    expect(key('Enter', {}, input).defaultPrevented).toBe(true);
    expect(sentTypes()).toEqual(['text.input']);
  });

  it('keeps the text when offline', async () => {
    await begin('?mic=off');
    h.session.online = false;
    typed('hello');
    expect($<HTMLTextAreaElement>('user-input').value).toBe('hello');
    expect(state()).toBe('idle');
  });

  it('Stop interrupts the turn', async () => {
    await begin('?mic=off');
    typed('hello');
    $('stop-btn').click();
    expect(sentTypes()).toEqual(['text.input', 'interrupt']);
    expect(state()).toBe('idle');
  });
});

describe('server errors and reconnects', () => {
  it('shows an error and ends the turn, except for busy', async () => {
    await begin('?mic=off');
    typed('hello');
    server({ type: 'error', code: 'busy', message: 'still answering' });
    expect($('log').textContent).toBe('still answering');
    expect(state()).toBe('thinking');
    server({ type: 'error', code: 'internal' as never, message: 'broke' });
    expect(state()).toBe('idle');
    expect(h.player.stopFiller).toHaveBeenCalled();
  });

  it('resets on disconnect and says it is reconnecting', async () => {
    await begin('?mic=off');
    typed('hello');
    h.session.ev.onStatus('closed');
    expect($('toast').textContent).toBe('Reconnecting...');
    expect(state()).toBe('idle');
    expect($<HTMLButtonElement>('ask-btn').disabled).toBe(true);
    ready();
    expect($('toast').textContent).toBe('');
  });

  it('turn.end without audio returns to idle', async () => {
    await begin('?mic=off');
    typed('show controls');
    server({ type: 'ui.command', command: 'reveal' });
    expect($('panel').hidden).toBe(false);
    server({ type: 'turn.end', reason: 'complete' });
    expect(state()).toBe('idle');
    server({ type: 'ui.command', command: 'hide' as never });
    expect($('panel').hidden).toBe(true);
  });
});

describe('server voice tuning', () => {
  it('offers problem reports when the server takes them, with the page and the talk filled in', async () => {
    reportsOn = true;
    try {
      await begin('?tier=low');
      h.session.ev.onMessage({ type: 'transcript.final', text: 'where do you live' });
      h.session.ev.onMessage({ type: 'reply.text.delta', text: 'Seattle.' });
      const section = $('report-section') as HTMLDetailsElement;
      await vi.waitFor(() => expect(section.hidden).toBe(false), WAIT);
      section.open = true;
      section.dispatchEvent(new Event('toggle'));
      await vi.waitFor(() => expect($('report-preview')).toBeTruthy(), WAIT);
      expect($('report-preview').textContent).toMatch(/tier: high[\s\S]*fps: 60[\s\S]*URL settings: expressions=0 tier=low/);
      $('report-talk').click();
      expect($('report-preview').textContent).toContain('You: where do you live\nOwyn (AI): Seattle.');
    } finally {
      reportsOn = false;
    }
  });

  it('sends the page details for a report told to Owyn, and opens the form with it when asked', async () => {
    reportsOn = true;
    try {
      await begin('?tier=low');
      h.session.ev.onMessage({ type: 'report.status', state: 'open' });
      await vi.waitFor(() => expect(h.session.sent).toContainEqual({ type: 'report.context', context: expect.objectContaining({ tier: 'high', fps: '60' }) }), WAIT);
      expect(JSON.stringify(h.session.sent.find((m: any) => m.type === 'report.context'))).not.toMatch(/errors|conversation|params/);
      await vi.waitFor(() => expect($('voice-commands').textContent).toContain('report a bug'), WAIT);
      h.session.ev.onMessage({ type: 'report.status', state: 'form', text: 'The mouth froze.' });
      await vi.waitFor(() => expect(($('report-text') as HTMLTextAreaElement).value).toBe('The mouth froze.'), WAIT);
      expect($('panel').hidden).toBe(false);
      expect(($('report-section') as HTMLDetailsElement).open).toBe(true);
    } finally {
      reportsOn = false;
    }
  });

  it("puts the performance numbers in the report form with the readout's Send button", async () => {
    reportsOn = true;
    const ticks: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => ticks.push(f));
    try {
      await begin('?perf=1');
      let send!: HTMLButtonElement;
      await vi.waitFor(async () => {
        await frame(600);
        ticks.splice(0).forEach((f) => f(now));
        send = document.querySelectorAll<HTMLButtonElement>('.perf button')[1]!;
        expect(send.hidden).toBe(false);
      }, WAIT);
      send.click();
      await vi.waitFor(() => expect(($('report-text') as HTMLTextAreaElement).value).toContain('Performance readout (?perf=1):\nfps'), WAIT);
      expect(($('report-category') as HTMLSelectElement).value).toBe('slow');
      expect(($('report-text') as HTMLTextAreaElement).value).not.toContain('screen ');
      expect($('panel').hidden).toBe(false);
    } finally {
      reportsOn = false;
    }
  });

  it('offers no problem reports on the kiosk', async () => {
    reportsOn = true;
    voiceConfig = { hangoverMs: 910 };
    try {
      await begin('?kiosk=1&debug=1');
      await vi.waitFor(async () => {
        await frame(300);
        expect($('debug').textContent).toContain('hangover 910+');
      }, WAIT);
      expect($('report-section').hidden).toBe(true);
      h.session.ev.onMessage({ type: 'report.status', state: 'form', text: 'x' });
      expect($('panel').hidden).toBe(true);
    } finally {
      reportsOn = false;
    }
  });

  it("applies /api/config values, and the visitor's own settings win", async () => {
    voiceConfig = { hangoverMs: 900, playerLeadMs: 200, vadNeural: 0 };
    const { store } = await begin('?debug=1');
    expect(h.player.lead).toBeCloseTo(0.2);
    await frame(300);
    expect($('debug').textContent).toContain('hangover 900+');
    expect($('debug').textContent).toContain('vad energy');
    store.set('hangover', 400);
    store.set('lead', 100);
    await frame(300);
    expect($('debug').textContent).toContain('hangover 400+');
    expect(h.player.lead).toBeCloseTo(0.1);
    // switching the detector while hands-free
    store.set('vad', 'silero');
    expect(h.scorer).not.toBeNull();
    store.set('vad', 'energy');
    store.set('fillers', 0);
    store.set('fillers', 800);
    await frame(300);
    expect($('debug').textContent).toContain('load 5 ms');
  });
});

describe('panel, settings menu and keys', () => {
  it('reveals with the hotspot and ` key, hides with Escape and close', async () => {
    await start();
    $('hotspot').click();
    expect($('panel').hidden).toBe(false);
    key('Escape');
    expect($('panel').hidden).toBe(true);
    key('`');
    expect($('panel').hidden).toBe(false);
    $('panel-close').click();
    expect($('panel').hidden).toBe(true);
    key('`', {}, $('user-input'));
    expect($('panel').hidden).toBe(true);
    vi.spyOn($('panel'), 'hidden', 'get').mockReturnValueOnce('until-found');
    $('hotspot').click();
    expect($('panel').hidden).toBe(false);
    $('panel-close').click();
    vi.spyOn($('panel'), 'hidden', 'get').mockReturnValueOnce('until-found');
    key('`');
    expect($('panel').hidden).toBe(false);
  });

  it('reveals on a triple tap on the face', async () => {
    const { store } = await start();
    const stage = $('stage');
    for (let i = 0; i < 3; i++) {
      stage.dispatchEvent(new MouseEvent('pointerdown'));
      stage.dispatchEvent(new MouseEvent('pointerup'));
    }
    expect($('panel').hidden).toBe(false);
    store.set('orbit', true);
  });

  it('keeps the quick controls and settings in step', async () => {
    const { store } = await start();
    change($<HTMLInputElement>('captions-toggle'), true);
    expect(store.bool('captions')).toBe(true);
    change($<HTMLInputElement>('volume'), '0.25', 'input');
    expect(store.num('volume')).toBe(0.25);
    expect(h.player.setVolume).toHaveBeenLastCalledWith(0.25);
    store.set('volume', 0.75);
    expect($<HTMLInputElement>('volume').value).toBe('0.75');
  });

  it('offers debug actions and live values in the settings menu', async () => {
    const { store } = await start('?debug=1');
    $('settings-link').click();
    expect($('panel').hidden).toBe(false);
    expect($<HTMLDetailsElement>('settings-section').open).toBe(true);
    const host = $('settings-host');
    host.querySelector<HTMLButtonElement>('[data-action="reset-view"]')!.click();
    expect(h.avatar.resetView).toHaveBeenCalled();
    host.querySelector<HTMLButtonElement>('[data-action^="expr-"]')!.click();
    expect(h.avatar.expressions.fire).toHaveBeenCalled();
    await vi.waitFor(() => expect(host.textContent).toContain('other (2.0 MB)'), WAIT);
    // every "auto" slider shows what is in effect
    const out = (k: string) => host.querySelector(`[data-key="${k}"]`)!.parentElement!.querySelector('output')!.textContent;
    expect(out('hangover')).toBe('auto (500 ms)');
    expect(out('lead')).toBe('auto (80 ms)');
    expect(out('attractdwell')).toContain('auto (1.2');
    expect(out('lipSmooth')).toMatch(/^auto \(\d+ ms\)/);
    store.set('wind', 'breeze');
    expect(out('windstrength')).toMatch(/^auto \(0\.\d+/);
  });

  it('falls back to the default head in the menu when the server lists none', async () => {
    models = null;
    await start('?debug=1');
    await vi.waitFor(() => expect($('settings-host').querySelector('select[data-key="head"]')!.textContent).toBe('head'), WAIT);
    models = [{ name: 'other', bytes: 2_000_000 }];
  });
});

describe('gaze', () => {
  it('follows the pointer, then returns to the viewer', async () => {
    await start();
    h.avatar.lookAt.mockClear();
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: innerWidth, clientY: 0 }));
    expect(h.avatar.lookAt).toHaveBeenLastCalledWith({ x: 1, y: 1, z: 0 });
    await tick(2500);
    expect(h.avatar.lookAt).toHaveBeenLastCalledWith(null);
    h.avatar.dragging.mockReturnValue(true);
    h.avatar.lookAt.mockClear();
    window.dispatchEvent(new MouseEvent('pointermove'));
    expect(h.avatar.lookAt).not.toHaveBeenCalled();
    document.documentElement.dispatchEvent(new Event('pointerleave'));
    expect(h.avatar.lookAt).toHaveBeenCalledWith(null);
  });
});

describe('camera', () => {
  const face = { id: 1, box: { x: 0.4, y: 0.3, w: 0.2, h: 0.2, score: 1 } };

  it('toggles from the panel, explains a refusal, and reports a failure', async () => {
    await start();
    const toggle = $<HTMLInputElement>('camera-toggle');
    change(toggle, true);
    expect(h.camera.start).toHaveBeenCalled();
    expect(toggle.checked).toBe(true);
    change(toggle, false);
    expect(h.camera.stop).toHaveBeenCalled();
    h.camera.become('denied');
    expect($('camera-help').hidden).toBe(false);
    expect($('camera-help').textContent).toContain('follows your pointer');
    h.camera.become('error');
    expect($('toast').textContent).toContain("couldn't start");
    expect($('camera-help').hidden).toBe(true);
  });

  it('starts itself with ?camera=1, looks at the visitor and tells the server how many are there', async () => {
    const { store } = await begin('?camera=1&mic=off');
    expect(h.camera.autoStart).toHaveBeenCalled();
    h.camera.faces = [face];
    h.camera.target = { x: 1, y: 2, z: 3 };
    await frame(100);
    expect(h.avatar.lookAt).toHaveBeenLastCalledWith({ x: 1, y: 2, z: 3 });
    expect(h.camera.eyes).toBeTruthy();
    expect(sentTypes()).not.toContain('presence');
    h.avatar.lookAt.mockClear();
    window.dispatchEvent(new MouseEvent('pointermove'));
    expect(h.avatar.lookAt).not.toHaveBeenCalled(); // the camera wins over the pointer
    await frame(1600);
    expect(h.session.sent).toContainEqual({ type: 'presence', people: 1 });
    h.camera.target = null;
    await frame(100);
    expect(h.avatar.lookAt).toHaveBeenLastCalledWith(null);
    h.camera.faces = [];
    await frame(100);
    expect(h.session.sent.at(-1)).toEqual({ type: 'presence', people: 0 });
    h.camera.become('off');
    await frame();
    expect(h.env.tick).toHaveBeenCalled();
    store.set('camfov', 90);
  });

  it('shows the debug window and gaze marker only when asked', async () => {
    const { store } = await start('?debug=1');
    expect($('camera-debug-link').textContent).toBe('camera: off, enable');
    $('camera-debug-link').click();
    expect(h.camDebug.visible).toBe(true);
    expect(h.camDebug.attachEnv).toHaveBeenCalledWith(h.env);
    h.camera.target = { x: 0, y: 0, z: 1 };
    await frame(300);
    expect(h.marker.update).toHaveBeenCalled();
    expect(h.camDebug.draw).toHaveBeenCalled();
    expect(document.body.dataset.gazeMarker).toBe('1');
    expect($('debug').textContent).toContain('camenv on');
    expect($('debug').textContent).toContain('faces 0');
    store.set('camdebug', false);
    expect(h.camDebug.visible).toBe(false);
    expect(h.marker.group.visible).toBe(false);
    $('camera-debug-link').click();
    expect(h.camera.stop).toHaveBeenCalled();
    store.set('camfov', 90);
    expect(h.camera.setConfig).toHaveBeenLastCalledWith(expect.objectContaining({ hfovDeg: 90 }));
  });

  it('calibrates on eye contact', async () => {
    await start();
    $('calibrate-btn').click();
    await tick();
    expect($('toast').textContent).toBe('calibrated');
    expect(h.calibrator.geometry()).toMatchObject({ eyes: expect.any(Object), left: expect.any(Object), right: expect.any(Object) });
  });
});

describe('attract mode', () => {
  const face = { id: 7, box: { x: 0.4, y: 0.3, w: 0.2, h: 0.2, score: 1 } };

  async function walkUp() {
    h.camera.faces = [face];
    for (let i = 0; i < 20; i++) await frame(200);
  }

  it('greets someone who walks up', async () => {
    await begin('?mic=off&camera=0');
    const toggle = $<HTMLInputElement>('attract-toggle');
    expect(toggle.checked).toBe(false);
    const { AttractController } = await import('../attract');
    const clips = vi.spyOn(AttractController.prototype, 'setClips');
    change(toggle, true);
    expect(h.camera.start).toHaveBeenCalled();
    await vi.waitFor(() => expect(clips).toHaveBeenCalled(), WAIT);
    await walkUp();
    expect(h.player.playFiller).toHaveBeenCalled();
    expect(h.avatar.greet).toHaveBeenCalledWith('greet');
    expect(h.camera.preferTrack).toHaveBeenCalledWith(7);
  });

  it('the kiosk starts without a tap when autoplay is allowed and opens the mic after greeting', async () => {
    const close = vi.fn(async () => {});
    vi.stubGlobal('AudioContext', class { state = 'running'; close = close; });
    const { store } = await start('?attract=1&camera=1&mic=off&debug=1');
    ready();
    await tick();
    expect(window.__owyn!.started).toBe(true);
    expect(close).toHaveBeenCalled();
    await tick();
    await walkUp();
    for (let i = 0; i < 10; i++) await frame(200);
    await vi.waitFor(() => expect(store.str('mode')).toBe('handsfree'), WAIT);
    expect((window as any).__owynAttract).toBeDefined();
    expect($('debug').textContent).toContain('attract');
    store.set('attractdwell', 3);
    store.set('attract', false);
    expect($<HTMLInputElement>('attract-toggle').checked).toBe(false);
  });

  it('the kiosk waits for a tap when autoplay is blocked', async () => {
    vi.stubGlobal('AudioContext', class { state = 'suspended'; close = async () => {}; });
    await start('?attract=1&camera=1');
    ready();
    expect(window.__owyn!.started).toBe(false);
  });

  it('stays quiet when the greetings cannot be loaded', async () => {
    manifestOk = false;
    await begin('?attract=1&mic=off');
    await vi.waitFor(() => expect(console.info).toHaveBeenCalledWith('greetings unavailable:', expect.anything()), WAIT);
    h.camera.become('on');
    await walkUp();
    expect(h.player.playFiller).not.toHaveBeenCalled();
  });
});

describe('"what do you see?"', () => {
  const lookButton = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('#look button')].find((b) => b.textContent === label)!;
  const request = () => {
    server({ type: 'vision.request', id: 'r1', expiresMs: 120_000 });
    server({ type: 'turn.end', reason: 'complete' });
  };
  beforeEach(() => {
    HTMLImageElement.prototype.decode = vi.fn(async () => {});
    visionOn = true;
  });

  it.each([['?vision=0', true], ['', false], ['?kiosk=1', true]])('is absent without both the setting and the server, and on the kiosk (%s, server %s)', async (query, on) => {
    visionOn = on;
    await begin(query);
    expect(h.session.vision).toBe(query === '');
    expect($('look-btn').closest<HTMLElement>('.row')!.hidden).toBe(true);
    expect($('your-data').hidden).toBe(true);
    expect($('look')).toBeNull();
    server({ type: 'vision.request', id: 'r1', expiresMs: 1000 });
    server({ type: 'vision.status', id: 'r1', state: 'deleted' });
    expect(sentTypes()).not.toContain('vision.frame');
  });

  it('the button asks, the approved picture starts his turn, and he hears nothing meanwhile', async () => {
    const loaded = await fillersLoaded();
    await begin('?vision=1&camera=1');
    await loaded();
    expect($('look-btn').closest<HTMLElement>('.row')!.hidden).toBe(false);
    h.session.online = false;
    $('look-btn').click();
    expect($('toast').textContent).toContain('Reconnecting');
    h.session.online = true;
    $('look-btn').click();
    expect(sentTypes()).toContain('vision.ask');
    expect(state()).toBe('thinking');
    request();
    expect(state()).toBe('idle');
    const frames = h.session.audio.length;
    utterance();
    key(' ', { code: 'Space' });
    key('`');
    expect(h.session.audio).toHaveLength(frames);
    expect($('panel').hidden).toBe(true);
    const asked = h.session.sent.length;
    $('look-btn').click();
    expect(h.session.sent).toHaveLength(asked);

    lookButton('Take a picture').click();
    await tick(3000);
    expect(h.player.shutter).toHaveBeenCalled();
    lookButton('Send this picture').click();
    expect(h.session.sent.at(-1)).toMatchObject({ type: 'vision.frame', id: 'r1', data: 'AQID', shown: [] });
    expect(state()).toBe('thinking');
    server({ type: 'vision.status', id: 'r1', state: 'received' });
    server({ type: 'turn.slow', reason: 'vision' });
    await frame(800);
    expect(h.player.playFiller).toHaveBeenCalled();
    server({ type: 'vision.status', id: 'r1', state: 'deleted' });
    server({ type: 'reply.text.delta', text: 'You are waving.' });
    server({ type: 'audio.start', mimeType: 'x', sampleRate: 24000 });
    expect(state()).toBe('speaking');
    expect($('caption').textContent).toBe('You are waving.');
    utterance();
    expect(h.session.audio.length).toBeGreaterThan(frames);
  });

  it('starts the conversation when the button is the first thing pressed', async () => {
    await start('?vision=1');
    ready();
    $('look-btn').click();
    expect(window.__owyn!.started).toBe(true);
    expect(sentTypes()).toContain('vision.ask');
  });

  it('Escape cancels, also with the focus elsewhere; a refused picture ends the wait', async () => {
    await begin('?vision=1&camera=1');
    request();
    key('Escape');
    expect(h.session.sent.at(-1)).toEqual({ type: 'vision.cancel', id: 'r1', reason: 'declined' });
    expect($('look').hidden).toBe(true);
    request();
    lookButton('Take a picture').click();
    await tick(3000);
    lookButton('Send this picture').click();
    server({ type: 'vision.status', id: 'r1', state: 'refused' });
    expect(state()).toBe('idle');
    expect($('toast').textContent).toContain("didn't look");
  });

  it('declines a request from a turn the visitor interrupted', async () => {
    await begin('?vision=1');
    typed('what do you see');
    $('stop-btn').click();
    server({ type: 'vision.request', id: 'r1', expiresMs: 1000 });
    expect(h.session.sent.at(-1)).toEqual({ type: 'vision.cancel', id: 'r1', reason: 'declined' });
    expect($('look').hidden).toBe(true);
  });

  it('shows the camera light for its own camera, explains a refusal, and says when the connection drops', async () => {
    const { mountDisclosure } = await import('../guard');
    mountDisclosure();
    const light = document.querySelector<HTMLElement>('#ai-disclosure .cam')!;
    const track = { stop: vi.fn() };
    const getUserMedia = vi.fn(async (): Promise<unknown> => ({ getTracks: () => [track] }));
    vi.stubGlobal('navigator', { ...navigator, userAgent: 'Chrome/1', mediaDevices: { getUserMedia } });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    await begin('?vision=1');
    request();
    lookButton('Take a picture').click();
    await tick(10);
    expect(light.hidden).toBe(false);
    h.session.ev.onStatus('closed');
    expect(track.stop).toHaveBeenCalled();
    expect(light.hidden).toBe(true);
    expect($('toast').textContent).toContain('no picture was sent');
    ready();
    expect($('toast').textContent).toContain('no picture was sent');

    getUserMedia.mockRejectedValue(Object.assign(new Error(), { name: 'NotAllowedError' }));
    request();
    await tick();
    expect($('toast').textContent).toContain('Camera blocked');
    expect(h.session.sent.at(-1)).toMatchObject({ type: 'vision.cancel', reason: 'no_camera' });
    expect(state()).toBe('thinking');
    getUserMedia.mockRejectedValue(new Error());
    server({ type: 'turn.end', reason: 'complete' });
    request();
    await tick();
    expect($('toast').textContent).toContain("couldn't start");
  });

  it('"Your data" opens from the first screen and from its address', async () => {
    await start('?vision=1');
    const link = document.querySelector<HTMLAnchorElement>('#intro a')!;
    expect(link.hidden).toBe(false);
    link.click();
    expect($('panel').hidden).toBe(false);
    expect($<HTMLDetailsElement>('about-section').open).toBe(true);
    expect(document.activeElement?.textContent).toBe('Your data');
    $('panel-close').click();
    history.replaceState(null, '', '/?vision=1#your-data');
    window.dispatchEvent(new Event('hashchange'));
    expect($('panel').hidden).toBe(false);
  });
});

describe('voice commands', () => {
  let granted = false;
  beforeEach(() => {
    granted = false;
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn() } });
    Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: vi.fn(async () => ({ state: granted ? 'granted' : 'prompt' })) } });
  });
  afterEach(() => {
    delete (navigator as any).mediaDevices;
    delete (navigator as any).permissions;
  });

  it('lists what works here in About, and tells the server about the camera', async () => {
    await begin('?mic=off');
    expect(h.session.device).toEqual({ camera: true, kiosk: false, calibrate: true, scenes: true, mirror: true, report: true, remember: true, styles: false });
    expect($('voice-commands').textContent).toContain('turn on your camera');
    expect($('voice-commands').textContent).not.toContain('what do you see');
    expect(h.session.sent).toContainEqual({ type: 'camera.state', on: false, granted: false });
    h.camera.become('on');
    await tick();
    expect(h.session.sent.at(-1)).toEqual({ type: 'camera.state', on: true, granted: true });
  });

  it('camera_on without permission offers one tap; camera_off stops at once', async () => {
    await begin('?mic=off');
    server({ type: 'ui.command', command: 'camera_on' });
    await tick();
    expect(h.camera.start).not.toHaveBeenCalled();
    expect($('camera-offer').hidden).toBe(false);
    $('camera-allow').click();
    expect(h.camera.start).toHaveBeenCalled();
    expect($('camera-offer').hidden).toBe(true);
    server({ type: 'ui.command', command: 'camera_off' });
    expect(h.camera.stop).toHaveBeenCalled();
    expect($('panel').hidden).toBe(true);
  });

  it('mirror_on copies the face and asks for the camera; mirror_off and camera off stop it', async () => {
    await begin('?mic=off');
    expect(h.avatar.mirror.on).toBe(false);
    server({ type: 'ui.command', command: 'mirror_on' });
    await tick();
    expect(h.avatar.mirror.on).toBe(true);
    expect(h.camera.mirroring).toBe(true);
    expect($('camera-offer').hidden).toBe(false);
    $('camera-allow').click();
    h.camera.onExpression({ blendshapes: {}, yaw: 0, pitch: 0, roll: 0 }, true);
    expect(h.avatar.mirror.feed).toHaveBeenCalled();
    server({ type: 'ui.command', command: 'mirror_off' });
    expect(h.avatar.mirror.on).toBe(false);
    expect(h.camera.stop).not.toHaveBeenCalled();
    server({ type: 'ui.command', command: 'mirror_on' });
    server({ type: 'ui.command', command: 'camera_off' });
    expect(h.avatar.mirror.on).toBe(false);
    expect(localStorage.getItem('owyn:settings') ?? '').not.toContain('mirror');
  });

  it('?mirror=1 starts the camera; off by default and on a kiosk not asked to', async () => {
    await begin('?mic=off&mirror=1');
    expect(h.avatar.mirror.on).toBe(true);
    expect(h.camera.autoStart).toHaveBeenCalled();
  });

  it('a kiosk ignores mirror_on unless set', async () => {
    await begin('?mic=off&kiosk=1');
    server({ type: 'ui.command', command: 'mirror_on' });
    expect(h.avatar.mirror.on).toBe(false);
  });

  it('camera_on with the permission granted starts it; the offer can be dismissed', async () => {
    await begin('?mic=off');
    server({ type: 'ui.command', command: 'camera_on' });
    await tick();
    $('camera-dismiss').click();
    expect($('camera-offer').hidden).toBe(true);
    granted = true;
    server({ type: 'ui.command', command: 'camera_on' });
    await tick();
    expect(h.camera.start).toHaveBeenCalledTimes(1);
  });

  it('eye contact: turns the camera on, waits until he has asked, samples and reports', async () => {
    granted = true;
    await begin('?mic=off');
    h.player.playing = true;
    server({ type: 'ui.command', command: 'eye_contact' });
    await tick(500);
    expect(h.camera.start).toHaveBeenCalled();
    expect(h.calibrator.eyeContactChecked).not.toHaveBeenCalled(); // he is still talking
    h.player.playing = false;
    h.camera.faces = [{}];
    await tick(1000);
    expect(h.calibrator.eyeContactChecked).toHaveBeenCalledTimes(1);
    expect(h.session.sent.at(-1)).toEqual({ type: 'calibration.result', result: 'ok' });
  });

  it('eye contact: waits for the tap, and gives up quietly when dismissed or stopped', async () => {
    await begin('?mic=off');
    server({ type: 'ui.command', command: 'eye_contact' });
    await tick(300);
    $('camera-dismiss').click();
    await tick(10_000);
    server({ type: 'ui.command', command: 'eye_contact' });
    await tick(300);
    $('camera-allow').click();
    $('stop-btn').click();
    await tick(10_000);
    expect(h.calibrator.eyeContactChecked).not.toHaveBeenCalled();
    expect(sentTypes()).not.toContain('calibration.result');
  });

  it('a kiosk keeps its calibration unless set otherwise', async () => {
    await begin('?mic=off&kiosk=1');
    expect(h.session.device).toEqual({ camera: true, kiosk: true, calibrate: false, scenes: false, mirror: false, report: false, remember: false, styles: false });
    expect($('voice-commands').textContent).not.toContain('make eye contact');
  });

});

describe('rooms and outfits by voice', () => {
  const change = (c: object) => server({ type: 'ui.command', command: 'scene', change: c });
  const outfit = () => h.avatar.setWear.mock.lastCall[0];

  it('wears what was asked for this visit, and a new room brings its own clothes', async () => {
    await begin('?mic=off');
    change({ wear: { outfit: 'suit' } });
    await tick();
    expect(outfit().outfit).toBe('suit');
    expect(h.session.sent.at(-1)).toEqual({ type: 'scene', outfit: 'suit' });
    expect(localStorage.getItem('owyn:settings') ?? '').not.toContain('suit');
    change({ room: 'hangar' });
    await tick();
    expect(outfit().outfit).toBe('flight');
    expect(h.session.sent.at(-1)).toEqual({ type: 'scene', outfit: 'flight', scene: 'hangar' });
    change({ room: 'default' });
    await tick();
    expect(outfit().outfit).toBe('tshirt');
  });

  it('renders the painting rooms plain while styles are switched off, whatever is asked', async () => {
    await begin('?mic=off&style=oil');
    expect(h.session.device).toMatchObject({ styles: false });
    for (const room of ['rembrandt', 'royal']) {
      change({ room });
      await tick();
      expect(h.session.sent.at(-1)).toMatchObject({ scene: room });
      expect(h.session.sent.at(-1)).not.toHaveProperty('style');
    }
    change({ style: 'oil' });
    await tick();
    expect(h.session.sent.at(-1)).not.toHaveProperty('style');
  });

  it('paints the painting rooms, and a style asked for wins until reset', async () => {
    await begin('?mic=off&styles=1');
    expect(h.session.device).toMatchObject({ styles: true });
    change({ room: 'rembrandt' });
    await tick();
    expect(h.session.sent.at(-1)).toMatchObject({ scene: 'rembrandt', style: 'oil' });
    change({ room: 'royal' });
    await tick();
    expect(h.session.sent.at(-1)).toMatchObject({ scene: 'royal', style: 'oldmaster' });
    change({ style: 'off' });
    await tick();
    expect(h.session.sent.at(-1)).not.toHaveProperty('style');
    change({ room: 'study' });
    change({ style: 'oil' });
    await tick();
    expect(h.session.sent.at(-1)).toMatchObject({ scene: 'study', style: 'oil' });
    change({ reset: true });
    await tick();
    expect(h.session.sent.at(-1)).not.toHaveProperty('style');
  });

  it('a room that does not load leaves things as they were, and says so', async () => {
    await begin('?mic=off');
    change({ wear: { outfit: 'suit' } });
    h.roomError = true;
    change({ room: 'hangar' });
    await tick(500);
    expect(outfit().outfit).toBe('suit');
    expect(h.session.sent.at(-1)).toEqual({ type: 'scene.failed' });
  });

  it.each(['?mic=off&kiosk=1', '?mic=off&kiosk=1&kioskscenes=0'])('keeps kiosk scene commands off: %s', async (query) => {
    await begin(query);
    expect(h.session.device.scenes).toBe(false);
    expect($('voice-commands').textContent).not.toContain('take me to the hangar');
    expect($('voice-commands').textContent).not.toContain('put on the suit');
    h.avatar.setWear.mockClear();
    change({ wear: { outfit: 'suit' } });
    change({ room: 'hangar' });
    await tick();
    expect(h.avatar.setWear).not.toHaveBeenCalled();
  });

  it('opts a kiosk into room and outfit commands', async () => {
    await begin('?mic=off&kiosk=1&kioskscenes=1');
    expect(h.session.device.scenes).toBe(true);
    expect($('voice-commands').textContent).toContain('take me to the hangar');
    expect($('voice-commands').textContent).toContain('put on the suit');
    change({ wear: { outfit: 'suit' } });
    await tick();
    expect(outfit().outfit).toBe('suit');
  });

  it('keeps web scene commands available even with the kiosk setting off', async () => {
    await begin('?mic=off&kioskscenes=0');
    expect(h.session.device.scenes).toBe(true);
    expect($('voice-commands').textContent).toContain('take me to the hangar');
    expect($('voice-commands').textContent).toContain('put on the suit');
  });
});

describe('clown horn', () => {
  const end = (extra: object = { joke: true }) => server({ type: 'turn.end', reason: 'complete', ...extra });
  const honks = () => h.player.playEffect.mock.calls;
  beforeEach(() => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
  });

  it('honks after he has finished a joke, in the clown outfit, and not again for a few turns', async () => {
    await begin('?mic=off&outfit=clown');
    expect(h.session.sent).toContainEqual({ type: 'scene', outfit: 'clown', jokes: true });
    h.player.playing = true;
    end();
    await frame(1000);
    expect(honks()).toHaveLength(0);
    h.player.playing = false;
    await frame();
    await frame(400);
    await vi.waitFor(() => expect(honks()).toEqual([[expect.anything(), 0.5]]), WAIT);
    for (let i = 0; i < 2; i++) {
      end();
      await frame();
      await frame(400);
    }
    expect(honks()).toHaveLength(1);
    end();
    await frame();
    await frame(400);
    await vi.waitFor(() => expect(honks()).toHaveLength(2), WAIT);
  });

  it.each([
    ['without the outfit', '?mic=off'],
    ['switched off', '?mic=off&outfit=clown&honk=0'],
    ['muted', '?mic=off&outfit=clown&volume=0'],
  ])('is silent %s', async (_name, query) => {
    await begin(query);
    end();
    await frame();
    await frame(400);
    await tick();
    expect(honks()).toHaveLength(0);
    expect(h.session.sent.filter((m: any) => m.jokes)).toEqual([]);
  });

  it('can be on without the outfit, and is quiet after an ordinary or interrupted turn', async () => {
    await begin('?mic=off&honk=1');
    expect(h.session.sent).toContainEqual({ type: 'scene', outfit: 'tshirt', jokes: true });
    end({});
    server({ type: 'turn.end', reason: 'interrupted', joke: true });
    await frame();
    await frame(400);
    await tick();
    expect(honks()).toHaveLength(0);
  });
});

describe('drunk mode', () => {
  const drinking = () => h.avatar.setDrunk.mock.calls.at(-1)?.[0];

  it('is off unless asked for, by the URL or by voice', async () => {
    await begin('?mic=off');
    expect(drinking()).toBe(false);
    server({ type: 'ui.command', command: 'scene', change: { drunk: true } });
    expect(drinking()).toBe(true);
    expect(h.session.sent).toContainEqual({ type: 'scene', outfit: 'tshirt', drunk: true });
    server({ type: 'ui.command', command: 'scene', change: { drunk: false } });
    expect(drinking()).toBe(false);
    expect(h.session.sent.at(-1)).toEqual({ type: 'scene', outfit: 'tshirt' });
  });

  it('wears off by itself a few minutes after the drink', async () => {
    await begin('?mic=off');
    vi.useFakeTimers();
    server({ type: 'ui.command', command: 'scene', change: { drunk: true } });
    vi.advanceTimersByTime(4 * 60_000 - 1);
    expect(drinking()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(drinking()).toBe(false);
    expect(h.session.sent.at(-1)).toEqual({ type: 'scene', outfit: 'tshirt' });
    vi.useRealTimers();
  });

  it('starts drunk with ?drunk=1', async () => {
    await begin('?mic=off&drunk=1');
    expect(drinking()).toBe(true);
    expect(h.session.sent).toContainEqual({ type: 'scene', outfit: 'tshirt', drunk: true });
  });

  it('is not switched by voice at a kiosk', async () => {
    await begin('?mic=off&kiosk=1');
    server({ type: 'ui.command', command: 'scene', change: { drunk: true } });
    expect(drinking()).toBe(false);
  });
});

describe('remember me', () => {
  const kept = () => JSON.parse(localStorage.getItem('owyn:me') ?? 'null');

  it('keeps and forgets the name from the panel and by voice command', async () => {
    await begin('?mic=off');
    expect(h.session.device.remember).toBe(true);
    const name = $<HTMLInputElement>('remember-name');
    const button = $<HTMLButtonElement>('remember-btn');
    name.value = '42';
    button.click();
    expect($('remember-status').textContent).toContain('in letters');
    expect(kept()).toBeNull();
    name.value = 'sam';
    key('a', {}, name);
    key('Enter', {}, name);
    expect(kept().name).toBe('Sam');
    expect(button.textContent).toBe('Forget me');
    expect(name.hidden).toBe(true);
    button.click();
    expect(kept()).toBeNull();
    server({ type: 'ui.command', command: 'remember_me', name: 'Sam' });
    expect($('remember-status').textContent).toContain('Sam');
    server({ type: 'ui.command', command: 'forget_me' });
    expect(kept()).toBeNull();
    server({ type: 'ui.command', command: 'remember_me' });
    expect($('toast').textContent).toContain("wouldn't keep");
  });

  it('greets by the kept name when they tap to talk, once', async () => {
    localStorage.setItem('owyn:me', JSON.stringify({ v: 1, name: 'Sam', since: new Date().toISOString().slice(0, 10) }));
    await begin('?mic=off');
    $('start-btn').click();
    expect(h.session.sent.filter((m: any) => m.type === 'text.input')).toEqual([{ type: 'text.input', text: "Hi, I'm Sam." }]);
  });

  it('lets their own typed question go first', async () => {
    localStorage.setItem('owyn:me', JSON.stringify({ v: 1, name: 'Sam', since: new Date().toISOString().slice(0, 10) }));
    await start('?mic=off');
    ready();
    typed('hello');
    expect(h.session.sent.filter((m: any) => m.type === 'text.input')).toEqual([{ type: 'text.input', text: 'hello' }]);
  });

  it('is off on the kiosk: nothing read, kept or offered', async () => {
    localStorage.setItem('owyn:me', JSON.stringify({ v: 1, name: 'Sam', since: new Date().toISOString().slice(0, 10) }));
    await begin('?kiosk=1&mic=off');
    expect(h.session.device.remember).toBe(false);
    expect($('remember-row').hidden).toBe(true);
    server({ type: 'ui.command', command: 'remember_me', name: 'Alex' });
    expect(kept().name).toBe('Sam');
    expect(h.session.sent.filter((m: any) => m.type === 'text.input')).toEqual([]);
  });
});

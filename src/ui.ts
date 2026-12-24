// Page chrome for a voice-first, fullscreen avatar: the first-run "tap to talk" moment, and a control panel that is
// hidden until revealed by a deliberate gesture (triple-tap or long-press on the face, the top-right corner hotspot,
// the ` key) or a voice command (server-matched; see shared/commands.ts). The AI disclosure (src/guard) stays visible above all of it.
import { MAX_INPUT_CHARS } from '../shared/protocol';
import type { VoiceMode } from './voice';

export type Settings = { captions: boolean; mode: VoiceMode; volume: number };

const SETTINGS_KEY = 'owyn.settings';
export const DEFAULT_SETTINGS: Settings = { captions: false, mode: 'handsfree', volume: 1 };

export function loadSettings(): Settings {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* private mode */
  }
}

export function renderShell(root: HTMLElement) {
  root.innerHTML = `
    <main class="stage" id="stage" aria-label="Owyn">
      <div class="backdrop" aria-hidden="true"></div>
      <div id="canvas-container" class="canvas"></div>
      <div class="vignette" aria-hidden="true"></div>
    </main>

    <div id="caption" class="caption" aria-live="polite" hidden></div>
    <div id="toast" class="toast" role="status" aria-live="polite"></div>
    
    <button id="hotspot" class="hotspot" aria-label="Show controls" aria-controls="panel" aria-expanded="false"></button>

    <div id="intro" class="intro">
      <button id="start-btn" class="start-btn" disabled>
        <span class="start-ring" aria-hidden="true"></span>
        <span class="start-label">Tap to talk to Owyn</span>
      </button>
      <div id="turnstile-host" class="turnstile-host"></div>
      <p class="intro-note">Uses your microphone. Speak whenever you like.</p>
    </div>

    <aside id="panel" class="panel" hidden aria-label="Controls">
      <div class="panel-head">
        <span class="panel-title">Owyn</span>
        <button id="panel-close" class="icon-btn" aria-label="Hide controls">&times;</button>
      </div>
      <form id="ask-form" class="ask">
        <textarea id="user-input" rows="2" maxlength="${MAX_INPUT_CHARS}" placeholder="Type to Owyn..."></textarea>
        <button id="ask-btn" type="submit" disabled>Send</button>
      </form>
      <div class="row">
        <button id="ptt-btn" class="ptt" hidden>Hold to talk</button>
        <button id="stop-btn">Stop</button>
      </div>
      <label class="row">Microphone
        <select id="mode-select">
          <option value="handsfree">Hands-free</option>
          <option value="ptt">Push to talk</option>
          <option value="off">Off</option>
        </select>
      </label>
      <label class="row"><span>Captions</span><input id="captions-toggle" type="checkbox" /></label>
      <label class="row"><span>Camera (look at me)</span><input id="camera-toggle" type="checkbox" /></label>
      <p id="camera-help" class="row" hidden></p>
      <label class="row"><span>Greet me when I walk up (camera)</span><input id="attract-toggle" type="checkbox" /></label>
      <button id="calibrate-btn" class="row" type="button">Calibrate: look at Owyn's eyes and click</button>
      <label class="row"><span>Show camera debug</span><input id="camdebug-toggle" type="checkbox" /></label>
      <label class="row" id="scenedebug-row" hidden><span>Scene editor</span><input id="scenedebug-toggle" type="checkbox" /></label>
      <label class="row"><span>Volume</span><input id="volume" type="range" min="0" max="1" step="0.05" /></label>
      <details class="about">
        <summary>About</summary>
        <p>This is an AI version of Owyn Richen: a 3D likeness, his cloned voice, and a language model briefed on him.
        It can be wrong. Audio you speak is transcribed to answer you and is not stored. The camera is optional: faces
        are found on this device only and the camera image also lights Owyn's face there; no video or images leave
        your browser. With "greet me when I walk up" on, the camera only notices that a face is there and getting
        closer, so Owyn can say hi: nobody is identified and nothing is stored.</p>
        <p>Show these controls with a triple-tap or long-press on the face, the top-right corner, the <kbd>\`</kbd> key,
        or by saying "show controls".</p>
      </details>
      <div id="log" class="log"></div>
    </aside>

    <div id="debug" class="debug" hidden></div>
    <button id="camera-debug-link" class="camera-debug-link" hidden></button>
  `;
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  return {
    stage: $('stage'),
    canvas: $('canvas-container'),
    caption: $('caption'),
    toast: $('toast'),
    hotspot: $<HTMLButtonElement>('hotspot'),
    intro: $('intro'),
    startBtn: $<HTMLButtonElement>('start-btn'),
    panel: $('panel'),
    panelClose: $<HTMLButtonElement>('panel-close'),
    askForm: $<HTMLFormElement>('ask-form'),
    input: $<HTMLTextAreaElement>('user-input'),
    askBtn: $<HTMLButtonElement>('ask-btn'),
    pttBtn: $<HTMLButtonElement>('ptt-btn'),
    stopBtn: $<HTMLButtonElement>('stop-btn'),
    modeSelect: $<HTMLSelectElement>('mode-select'),
    captionsToggle: $<HTMLInputElement>('captions-toggle'),
    volume: $<HTMLInputElement>('volume'),
    cameraToggle: $<HTMLInputElement>('camera-toggle'),
    cameraHelp: $('camera-help'),
    attractToggle: $<HTMLInputElement>('attract-toggle'),
    calibrateBtn: $<HTMLButtonElement>('calibrate-btn'),
    camdebugToggle: $<HTMLInputElement>('camdebug-toggle'),
    scenedebugRow: $<HTMLElement>('scenedebug-row'),
    scenedebugToggle: $<HTMLInputElement>('scenedebug-toggle'),
    cameraDebugLink: $<HTMLButtonElement>('camera-debug-link'),
    log: $('log'),
    debug: $('debug'),
  };
}

export type Shell = ReturnType<typeof renderShell>;

/** Shows/hides the control panel. */
export function setPanel(ui: Shell, open: boolean) {
  ui.panel.hidden = !open;
  ui.hotspot.setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('panel-open', open);
  if (open && !matchMedia('(pointer: coarse)').matches) ui.input.focus({ preventScroll: true });
}

/**
 * Deliberate reveal gestures on `el`: three taps within 700 ms, or a 700 ms press without moving. Ordinary single
 * taps and drags do nothing, so visitors can touch the face freely.
 */
export function onRevealGesture(el: HTMLElement, reveal: () => void) {
  let taps: number[] = [];
  let pressTimer = 0;
  let down: { x: number; y: number } | null = null;
  el.addEventListener('pointerdown', (e) => {
    down = { x: e.clientX, y: e.clientY };
    clearTimeout(pressTimer);
    pressTimer = window.setTimeout(() => {
      down = null;
      taps = [];
      reveal();
    }, 700);
  });
  const cancel = () => clearTimeout(pressTimer);
  el.addEventListener('pointermove', (e) => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 12) cancel();
  });
  el.addEventListener('pointercancel', cancel);
  el.addEventListener('pointerleave', cancel);
  el.addEventListener('pointerup', (e) => {
    cancel();
    if (!down) return;
    down = null;
    const now = e.timeStamp;
    taps = [...taps.filter((t) => now - t < 700), now];
    if (taps.length >= 3) {
      taps = [];
      reveal();
    }
  });
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}

let toastTimer = 0;
export function toast(ui: Shell, text: string, ms = 4000) {
  ui.toast.textContent = text;
  ui.toast.classList.toggle('show', !!text);
  clearTimeout(toastTimer);
  if (text) toastTimer = window.setTimeout(() => ui.toast.classList.remove('show'), ms);
}

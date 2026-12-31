// Page chrome for a voice-first, fullscreen avatar: the first-run "tap to talk" moment, and a control panel that is
// hidden until revealed by a deliberate gesture (triple-tap or long-press on the face, the top-right corner hotspot,
// the ` key) or a voice command (server-matched; see shared/commands.ts). The AI disclosure (src/guard) stays visible above all of it.
import { MAX_INPUT_CHARS } from '../shared/protocol';
import { availableCommands, examples, type CommandContext } from '../shared/command-registry';

export function renderShell(root: HTMLElement) {
  root.innerHTML = `
    <main class="stage" id="stage" aria-label="Owyn">
      <div class="backdrop" aria-hidden="true"></div>
      <div id="canvas-container" class="canvas"></div>
      <div class="vignette" aria-hidden="true"></div>
    </main>

    <div id="caption" class="caption" aria-live="polite" hidden></div>
    <div id="toast" class="toast" role="status" aria-live="polite"></div>
    <div id="camera-offer" class="camera-offer" role="group" aria-label="Turn on the camera" hidden>
      <button id="camera-allow" type="button">Allow camera</button>
      <button id="camera-dismiss" type="button" class="icon-btn" aria-label="Not now">&times;</button>
      <p>Faces are found on this device only.</p>
    </div>
    
    <button id="hotspot" class="hotspot" aria-label="Show controls" aria-controls="panel" aria-expanded="false"></button>

    <div id="intro" class="intro">
      <button id="start-btn" class="start-btn" disabled>
        <span class="start-ring" aria-hidden="true"></span>
        <span class="start-label">Tap to talk to Owyn</span>
      </button>
      <div id="turnstile-host" class="turnstile-host"></div>
      <p class="intro-note">Uses your microphone. Speak whenever you like.</p>
      <a class="intro-note" href="#your-data" data-pictures="on" hidden>Your data</a>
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
        <button id="help-btn" type="button">What can I say?</button>
      </div>
      <div class="row" data-pictures="on" hidden>
        <button id="look-btn" type="button" aria-describedby="look-hint">Show Owyn</button>
        <span id="look-hint" class="hint">One picture, faces covered. Or ask "what do you see?"</span>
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
      <label class="row"><span>Volume</span><input id="volume" type="range" min="0" max="1" step="0.05" /></label>
      <div id="remember-row" class="row remember" hidden>
        <label for="remember-name">Remember me</label>
        <input id="remember-name" type="text" maxlength="40" autocomplete="off" placeholder="Your first name" />
        <button id="remember-btn" type="button">Remember</button>
        <p id="remember-status" class="hint" role="status">Your name, kept in this browser only.</p>
      </div>
      <details id="settings-section" class="about settings-section">
        <summary>Settings</summary>
        <div id="settings-host"></div>
      </details>
      <details id="report-section" class="about report" hidden>
        <summary>Report a problem</summary>
        <div id="report-host"></div>
      </details>
      <details id="about-section" class="about">
        <summary>About</summary>
        <h3>Voice commands</h3>
        <ul id="voice-commands"></ul>
        <p>This is an AI version of Owyn Richen: a 3D likeness, his cloned voice, and a language model briefed on him.
        It can be wrong. Audio you speak is transcribed to answer you and is not stored. We don't store conversations;
        ElevenLabs keeps a copy of what he says aloud. The camera is optional: faces
        are found on this device only and the camera image also lights Owyn's face there; <span data-pictures="off">no video or images leave
        your browser.</span><span data-pictures="on" hidden>images stay on your device, with one exception: a picture you
        approve when you ask Owyn what he sees (below).</span> If you turn on "mirror me" (or ask him to copy you), your expression and head movement are read on this device so he can copy them. With several people in view it also watches, on this device, whose mouth is moving, to look at
        whoever is talking, and tells the server only how many people are there. With "greet me when I walk up" on, the camera only notices that a face is there and getting
        closer, so Owyn can say hi: nobody is identified and nothing is stored.</p>
        <p data-remember>If you say "remember me, I'm Sam", or use "Remember me" above, this browser keeps that name and the date for
        12 months, and nothing about your face or voice. On your next visit it is sent to him as if you had said it, and he
        greets you by it (so it can be in the copy ElevenLabs keeps). Remove it by saying "forget me", with "Forget me"
        above, or by clearing this site's data. Not at the installation.</p>
        <section id="your-data" data-pictures="on" hidden>
          <h3 tabindex="-1">Your data</h3>
          <ul>
            <li><strong>What you say or type</strong> goes to Cloudflare Workers AI, which turns speech into text and writes the
            answer. ElevenLabs gets the answer and speaks it. If he looks something up, the search goes out to the web.</li>
            <li><strong>A picture</strong> goes only if you ask Owyn what he sees and then press "Send this picture". What leaves this device is
            that one small picture, with every face your device found already covered, and a list of where the covers are: their position, and whether
            each is a face, a possible face or a spot you tapped. What is under a cover isn't sent, and neither is a place, a time or a name.
            Covering can miss a face, so check first.</li>
            <li><strong>Who looks at it:</strong> AI models that Cloudflare runs on its own computers. DeepSeek's model describes the picture (Google's
            Gemma if that one fails), and one of Cloudflare's checks that it's fit to describe. DeepSeek and Google don't get it. Nobody is identified.</li>
            <li><strong>What we keep:</strong> no recordings, transcripts or pictures, not in logs either. Our server wipes a picture from memory as soon as
            it has been looked at, within seconds. Owyn forgets the conversation when you leave (a name you asked him to remember stays in your browser). We count pictures and whether they worked, not what was in
            them. To stop overuse, the server also counts requests per internet address for about an hour, in memory.</li>
            <li><strong>What others keep:</strong> Cloudflare says it doesn't keep what it gets or train on it. ElevenLabs keeps a copy of what Owyn says
            aloud, which can include what he said about your picture.</li>
            <li><strong>Turning the camera off:</strong> a camera opened for a picture closes by itself once it's taken. Otherwise untick "Camera" above, say
            "turn off the camera", or block it in your browser's settings.</li>
            <li><strong>On this device:</strong> settings you change here stay in this browser, and your name too if you ask to be remembered
            (say "forget me" to remove it).</li>
            <li><strong>Deleting:</strong> we hold nothing of yours to delete once you leave.</li>
            <li><strong>Responsible:</strong> Owyn Richen, who made this site. Cloudflare and ElevenLabs handle what they get under
            their own terms.</li>
          </ul>
        </section>
        <p data-reports hidden>"Report a problem" posts what you write, with technical details of this page, as a public issue on GitHub.
        What you and Owyn just said goes along only if you tick the box for it. The form shows everything before it is sent.
        You can also tell Owyn "report a bug": an AI sums up what you say, he reads it to you, and only your yes posts it.</p>
        <p>Show these controls with a triple-tap or long-press on the face, the top-right corner, the <kbd>\`</kbd> key,
        or by saying "show controls".</p>
        <p>Lighting environments and rooms from <a href="https://polyhaven.com" target="_blank" rel="noopener">Poly Haven</a> (CC0).</p>
        <p><a href="https://github.com/owynrichen/owyn.ai/blob/main/docs/CREDITS.md" target="_blank" rel="noopener">Credits and sources</a></p>
      </details>
      <div id="log" class="log"></div>
    </aside>

    <div id="debug" class="debug" hidden></div>
    <button id="camera-debug-link" class="camera-debug-link" hidden></button>
    <button id="settings-link" class="settings-link" hidden aria-controls="panel">settings</button>
  `;
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  return {
    stage: $('stage'),
    canvas: $('canvas-container'),
    caption: $('caption'),
    toast: $('toast'),
    cameraOffer: $('camera-offer'),
    cameraAllow: $<HTMLButtonElement>('camera-allow'),
    cameraDismiss: $<HTMLButtonElement>('camera-dismiss'),
    voiceCommands: $('voice-commands'),
    rememberRow: $('remember-row'),
    rememberName: $<HTMLInputElement>('remember-name'),
    rememberBtn: $<HTMLButtonElement>('remember-btn'),
    rememberStatus: $('remember-status'),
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
    helpBtn: $<HTMLButtonElement>('help-btn'),
    lookBtn: $<HTMLButtonElement>('look-btn'),
    modeSelect: $<HTMLSelectElement>('mode-select'),
    captionsToggle: $<HTMLInputElement>('captions-toggle'),
    volume: $<HTMLInputElement>('volume'),
    cameraToggle: $<HTMLInputElement>('camera-toggle'),
    cameraHelp: $('camera-help'),
    attractToggle: $<HTMLInputElement>('attract-toggle'),
    calibrateBtn: $<HTMLButtonElement>('calibrate-btn'),
    reportSection: $<HTMLDetailsElement>('report-section'),
    reportHost: $('report-host'),
    aboutSection: $<HTMLDetailsElement>('about-section'),
    yourData: $('your-data'),
    settingsSection: $<HTMLDetailsElement>('settings-section'),
    settingsHost: $('settings-host'),
    settingsLink: $<HTMLButtonElement>('settings-link'),
    cameraDebugLink: $<HTMLButtonElement>('camera-debug-link'),
    log: $('log'),
    debug: $('debug'),
  };
}

export type Shell = ReturnType<typeof renderShell>;

/** Pictures can be sent ("what do you see?"): the button, "Your data" and the texts that say so, here and in the AI label's panel. */
export function allowPictures() {
  for (const el of document.querySelectorAll<HTMLElement>('[data-pictures]')) el.hidden = el.dataset.pictures === 'off';
}

/** Problems can be reported: the panel's section and the About text that says what is sent. */
export function allowReports(ui: Shell) {
  ui.reportSection.hidden = false;
  for (const el of document.querySelectorAll<HTMLElement>('[data-reports]')) el.hidden = false;
}

/** Opens the panel at "Your data" (#your-data). */
export function showYourData(ui: Shell) {
  setPanel(ui, true);
  ui.aboutSection.open = true;
  ui.yourData.scrollIntoView({ block: 'start' });
  ui.yourData.querySelector('h3')!.focus({ preventScroll: true });
}

/** The About panel's list: only what works here. */
export function listCommands(ui: Shell, ctx: CommandContext) {
  ui.voiceCommands.replaceChildren(...availableCommands(ctx).map((c) => Object.assign(document.createElement('li'), { textContent: `${examples(c)}: ${c.description}` })));
}

/** The panel's "Remember me": the box and button, or who is remembered and "Forget me". */
export function showRemembered(ui: Shell, me: { name: string; since: string } | null) {
  ui.rememberRow.hidden = false;
  ui.rememberName.hidden = !!me;
  ui.rememberName.value = '';
  ui.rememberBtn.textContent = me ? 'Forget me' : 'Remember';
  ui.rememberStatus.textContent = me ? `This browser has your name, ${me.name} (since ${me.since}).` : 'Your name, kept in this browser only.';
}

/** Shows/hides the control panel. */
export function setPanel(ui: Shell, open: boolean) {
  ui.panel.hidden = !open;
  ui.hotspot.setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('panel-open', open);
  if (open && !matchMedia('(pointer: coarse)').matches) ui.input.focus({ preventScroll: true });
}

/**
 * Deliberate reveal gestures on `el`: three taps within 700 ms, or a 700 ms press without moving. Ordinary single
 * taps and drags do nothing, so visitors can touch the face freely. `pressOff`: no long-press (while orbit is on a
 * press is the start of a drag); a tap that turned into a drag never counts.
 */
export function onRevealGesture(el: HTMLElement, reveal: () => void, pressOff: () => boolean = () => false) {
  let taps: number[] = [];
  let pressTimer = 0;
  let down: { x: number; y: number } | null = null;
  el.addEventListener('pointerdown', (e) => {
    down = { x: e.clientX, y: e.clientY };
    clearTimeout(pressTimer);
    if (pressOff()) return;
    pressTimer = window.setTimeout(() => {
      down = null;
      taps = [];
      reveal();
    }, 700);
  });
  const cancel = () => clearTimeout(pressTimer);
  el.addEventListener('pointermove', (e) => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 12) {
      cancel();
      down = null; // a drag, not a tap
    }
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

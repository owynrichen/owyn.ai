// AI disclosure: a small "AI likeness" label that is always visible, plus an info panel. It styles itself and sits
// above everything else, so it survives fullscreen layouts that hide the other controls. KEEP IT VISIBLE: visitors
// must always be able to tell they are talking to a synthetic likeness (ethics, and AI transparency rules for
// deepfakes/synthetic media such as EU AI Act art. 50). Also shows the service status (text-only / closed).
import type { ServiceState } from '../../shared/protocol';

const CSS = `
#ai-disclosure{position:fixed;right:12px;bottom:12px;z-index:2147483600;font:12px/1.3 system-ui,sans-serif;color:#fff}
#ai-disclosure>button{all:unset;cursor:pointer;padding:4px 8px;border-radius:999px;background:rgba(0,0,0,.55);
  border:1px solid rgba(255,255,255,.35);backdrop-filter:blur(4px);letter-spacing:.02em}
#ai-disclosure>button:focus-visible{outline:2px solid #fff;outline-offset:2px}
#ai-disclosure .status{margin-left:6px;opacity:.85}
#ai-disclosure .cam{margin-left:6px}
#ai-disclosure .cam::before{content:"";display:inline-block;width:7px;height:7px;margin-right:4px;border-radius:50%;background:#f44;vertical-align:1px}
#ai-disclosure .cam[hidden]{display:none}
#ai-disclosure .pic{margin-left:6px;padding:1px 6px;border-radius:999px;background:#fff;color:#111;white-space:nowrap}
#ai-disclosure .pic:empty{display:none}
#ai-disclosure .said{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
#ai-disclosure-panel{position:absolute;right:0;bottom:calc(100% + 8px);width:min(320px,80vw);padding:12px 14px;
  border-radius:10px;background:rgba(10,10,12,.92);border:1px solid rgba(255,255,255,.2);box-shadow:0 6px 24px rgba(0,0,0,.4)}
#ai-disclosure-panel[hidden]{display:none}
#ai-disclosure-panel p{margin:0 0 8px}
#ai-disclosure-panel p:last-child{margin:0}
`;

const STATUS_TEXT: Record<ServiceState, string> = { normal: '', text_only: '· text only today', closed: '· resting until tomorrow' };

let statusEl: HTMLElement | null = null;
let camEl: HTMLElement | null = null;
let picEls: HTMLElement[] = [];

export function mountDisclosure(parent: HTMLElement = document.body) {
  if (document.getElementById('ai-disclosure')) return;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  const root = document.createElement('div');
  root.id = 'ai-disclosure';
  root.innerHTML = `
    <div id="ai-disclosure-panel" role="dialog" aria-label="About this AI" hidden>
      <p><strong>This is an AI, not Owyn.</strong> You're talking to a synthetic likeness of Owyn Richen: a 3D model,
      a cloned voice and a language model. It can be wrong, and nothing it says is a promise or statement by the
      real Owyn.</p>
      <p>What you type or say is sent to AI services (Cloudflare Workers AI, ElevenLabs) to answer you. <span data-pictures="off">Conversations
      aren't stored.</span><span data-pictures="on" hidden>We don't store conversations; ElevenLabs keeps a copy of what the voice says.</span> The tone of the answer follows the words you use; nothing about your mood is kept.
      Please don't share personal information.</p>
      <p>The camera is off unless you turn it on. When it's on (red dot), faces are found on this device only, so the
      likeness can look at you (and copy your expression if you ask him to), and the camera image also lights Owyn's face, on this device only<span data-pictures="off">: no video, images or
      face data ever leave your browser.</span><span data-pictures="on" hidden>. Images stay on your device, with one exception: if you ask Owyn what
      he sees and approve the picture, that one picture goes to Cloudflare Workers AI to be described, with a list of where it is covered. Your device covers every
      face first, though it can miss one. We don't store the picture. More: "Your data", in About.</span> At the installation (or with "greet me" on) it also notices when someone walks
      up so it can say hi: face presence only, nobody is identified and nothing is stored.</p>
    </div>
    <button type="button" aria-expanded="false" aria-controls="ai-disclosure-panel">AI likeness ⓘ<span class="status"></span><span class="cam" hidden>camera on</span><span class="pic"></span></button>
    <span class="said" role="status"></span>`;
  parent.appendChild(root);
  const btn = root.querySelector('button')!;
  const panel = root.querySelector<HTMLElement>('#ai-disclosure-panel')!;
  statusEl = root.querySelector('.status');
  camEl = root.querySelector('.cam');
  picEls = [...root.querySelectorAll<HTMLElement>('.pic, .said')];
  const set = (open: boolean) => {
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
  };
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    set(Boolean(panel.hidden));
  });
  document.addEventListener('click', (e) => {
    if (!root.contains(e.target as Node)) set(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') set(false);
  });
}

export function showServiceState(state: ServiceState) {
  if (statusEl) statusEl.textContent = STATUS_TEXT[state] ? ` ${STATUS_TEXT[state]}` : '';
}

/** The camera indicator: shown, next to the AI label, for as long as the camera is on. */
export function showCameraOn(on: boolean) {
  if (camEl) camEl.hidden = !on;
}

/** What is happening to a picture the visitor approved ("Picture sent"), next to the AI label; '' = nothing. */
export function showPicture(text: string) {
  for (const el of picEls) el.textContent = text;
}

// Cloudflare Turnstile (invisible/managed) for session.start. Isolated so the page design can place or hide the host
// element freely: the widget only shows UI when Cloudflare needs an interactive check, inside `#turnstile-host`
// (created bottom-center if the page has none). Off when /api/config has no site key (local dev, offline install).
import { clientConfig } from './config';

type TurnstileApi = {
  render(el: HTMLElement, o: Record<string, unknown>): string;
  reset(id: string): void;
  remove(id: string): void;
};
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let api: Promise<TurnstileApi> | null = null;

function loadApi(): Promise<TurnstileApi> {
  api ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile missing')));
    s.onerror = () => reject(new Error('turnstile script failed'));
    document.head.appendChild(s);
  });
  return api;
}

function host(): HTMLElement {
  let el = document.getElementById('turnstile-host');
  if (!el) {
    el = document.createElement('div');
    el.id = 'turnstile-host';
    el.style.cssText = 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:2147483000';
    document.body.appendChild(el);
  }
  return el;
}

/** `where`: the element a check that needs a click appears in. A fresh single-use token, or undefined when Turnstile is off or fails (the server then refuses if it's on). */
export async function getTurnstileToken(where?: HTMLElement): Promise<string | undefined> {
  const { turnstileSiteKey } = await clientConfig();
  if (!turnstileSiteKey) return undefined;
  try {
    const t = await loadApi();
    return await new Promise<string>((resolve, reject) => {
      const id = t.render(where ?? host(), {
        sitekey: turnstileSiteKey,
        appearance: 'interaction-only',
        size: 'flexible',
        callback: (token: string) => {
          resolve(token);
          setTimeout(() => t.remove(id), 0);
        },
        'error-callback': () => {
          reject(new Error('turnstile error'));
          setTimeout(() => t.remove(id), 0);
        },
      });
    });
  } catch (err) {
    console.warn('turnstile:', err);
    return undefined;
  }
}

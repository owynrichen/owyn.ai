// @vitest-environment jsdom
// The public-site guards: the always-visible AI disclosure, Turnstile for session.start and the client config.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const load = async () => {
  vi.resetModules();
  return { guard: await import('.'), config: await import('./config'), turnstile: await import('./turnstile') };
};
const configured = (body: unknown, status = 200) => {
  const f = vi.fn(async () => Response.json(body, { status }));
  vi.stubGlobal('fetch', f);
  return f;
};
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  delete window.turnstile;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('client config', () => {
  it('is fetched once, uncached', async () => {
    const f = configured({ turnstileSiteKey: 'k' });
    const { config } = await load();
    expect(await config.clientConfig()).toEqual({ turnstileSiteKey: 'k' });
    await config.clientConfig();
    expect(f).toHaveBeenCalledTimes(1);
    expect(f).toHaveBeenCalledWith('/api/config', { cache: 'no-store' });
  });

  it('defaults to no Turnstile on an error status or no server', async () => {
    configured({}, 500);
    expect(await (await load()).config.clientConfig()).toEqual({ turnstileSiteKey: null });
    vi.stubGlobal('fetch', async () => Promise.reject(new Error('offline')));
    expect(await (await load()).config.clientConfig()).toEqual({ turnstileSiteKey: null });
  });
});

describe('disclosure', () => {
  it('names, in the texts about pictures, who prod really sends them to', async () => {
    const { readFileSync } = await import('node:fs');
    const { parse } = await import('yaml');
    const overlay = parse(readFileSync('deploy/k8s/overlays/prod/kustomization.yaml', 'utf8')) as { patches: Array<{ patch: string }> };
    const ops = overlay.patches.flatMap((p) => parse(p.patch) as Array<{ path: string; value: string }>);
    const prod = (name: string) => ops.find((o) => o.path === `/data/${name}`)?.value;
    expect(prod('VISION_PROVIDER')).toBe('workers-ai');
    expect(prod('VISION_MODEL')).toContain('deepseek');
    expect(prod('VISION_FALLBACK_MODEL')).toContain('gemma');
    expect(prod('VISION_CHECK_MODEL')).toContain('@cf/cloudflare/');

    const { renderShell, allowPictures } = await import('../ui');
    document.body.innerHTML = '<div id="app"></div>';
    renderShell(document.getElementById('app')!);
    (await load()).guard.mountDisclosure();
    const shown = (id: string) => {
      const copy = document.getElementById(id)!.cloneNode(true) as HTMLElement;
      for (const el of copy.querySelectorAll('[hidden]')) el.remove();
      return copy.textContent!.replace(/\s+/g, ' ');
    };
    expect(shown('ai-disclosure-panel')).toContain('no video, images or face data ever leave your browser');
    allowPictures();
    const label = shown('ai-disclosure-panel');
    expect(label).not.toMatch(/ever leave your browser|Conversations aren't stored/);
    expect(label).toMatch(/Cloudflare Workers AI to be described, with a list of where it is covered/);
    const data = shown('your-data');
    for (const said of ['Cloudflare', 'DeepSeek', 'Gemma', 'ElevenLabs', 'a list of where the covers are', 'Covering can miss a face', 'wipes a picture from memory', 'Turning the camera off']) expect(data).toContain(said);
    expect(shown('about-section')).not.toContain('no video or images leave');
  });

  it('mounts once, opens on click, closes on outside click or Escape, and shows status and camera', async () => {
    const { guard } = await load();
    guard.showServiceState('closed'); // before mounting: ignored
    guard.showCameraOn(true);
    guard.initGuard();
    guard.mountDisclosure();
    expect(document.querySelectorAll('#ai-disclosure')).toHaveLength(1);
    const root = document.getElementById('ai-disclosure')!;
    const btn = root.querySelector('button')!;
    const panel = document.getElementById('ai-disclosure-panel')!;
    expect(btn.textContent).toContain('AI likeness');
    expect(panel.hidden).toBe(true);
    btn.click();
    expect(panel.hidden).toBe(false);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    panel.click();
    expect(panel.hidden).toBe(false);
    document.body.click();
    expect(panel.hidden).toBe(true);
    btn.click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    expect(panel.hidden).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(panel.hidden).toBe(true);
    vi.spyOn(panel, 'hidden', 'get').mockReturnValueOnce('until-found');
    btn.click();
    expect(panel.hidden).toBe(false);

    const status = root.querySelector('.status')!;
    guard.onGuardMessage({ type: 'service.status', state: 'text_only' });
    expect(status.textContent).toContain('text only today');
    guard.onGuardMessage({ type: 'mood', mood: 'happy' as never });
    expect(status.textContent).toContain('text only today');
    guard.showServiceState('normal');
    expect(status.textContent).toBe('');
    const cam = root.querySelector<HTMLElement>('.cam')!;
    guard.showCameraOn(true);
    expect(cam.hidden).toBe(false);
    guard.showCameraOn(false);
    expect(cam.hidden).toBe(true);
    guard.showPicture('Picture sent');
    expect(btn.textContent).toContain('Picture sent');
    expect(root.querySelector('[role=status]')!.textContent).toBe('Picture sent');
  });
});

describe('Turnstile', () => {
  const script = () => document.head.querySelector('script')!;
  function api(outcome: 'callback' | 'error-callback') {
    const api = { remove: vi.fn(), reset: vi.fn(), render: vi.fn((_el: HTMLElement, o: any) => (queueMicrotask(() => o[outcome]('tok')), 'w1')) };
    return api;
  }

  it('is off without a site key', async () => {
    configured({ turnstileSiteKey: null });
    const { guard } = await load();
    expect(await guard.sessionStartExtras()).toEqual({});
    expect(script()).toBeNull();
  });

  it('loads the script once and gets a fresh token each time, removing the widget', async () => {
    configured({ turnstileSiteKey: 'k' });
    const { guard } = await load();
    const t = api('callback');
    const first = guard.sessionStartExtras();
    await flush();
    expect(script().src).toContain('challenges.cloudflare.com');
    window.turnstile = t;
    script().onload!(new Event('load'));
    expect(await first).toEqual({ turnstileToken: 'tok' });
    expect(await guard.sessionStartExtras()).toEqual({ turnstileToken: 'tok' });
    await flush();
    expect(document.head.querySelectorAll('script')).toHaveLength(1);
    expect(document.querySelectorAll('#turnstile-host')).toHaveLength(1);
    expect(t.render.mock.calls[0]![1]).toMatchObject({ sitekey: 'k', appearance: 'interaction-only' });
    expect(t.remove).toHaveBeenCalledWith('w1');
  });

  it('uses the page host element, and gives no token on a widget error', async () => {
    configured({ turnstileSiteKey: 'k' });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    document.body.innerHTML = '<div id="turnstile-host"></div>';
    const { turnstile } = await load();
    const t = api('error-callback');
    const p = turnstile.getTurnstileToken();
    await flush();
    window.turnstile = t;
    script().onload!(new Event('load'));
    expect(await p).toBeUndefined();
    await flush();
    expect(t.render.mock.calls[0]![0]).toBe(document.getElementById('turnstile-host'));
    expect(t.remove).toHaveBeenCalled();
  });

  it.each<[string, (s: HTMLScriptElement) => void]>([
    ['the script fails', (s) => s.onerror!(new Event('error'))],
    ['the script defines nothing', (s) => s.onload!(new Event('load'))],
  ])('gives no token when %s', async (_n, breakIt) => {
    configured({ turnstileSiteKey: 'k' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { turnstile } = await load();
    const p = turnstile.getTurnstileToken();
    await flush();
    breakIt(script());
    expect(await p).toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });
});

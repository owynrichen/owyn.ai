// @vitest-environment jsdom
// The "Report a problem" form: what it collects, that it shows what it sends, and how it answers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProblemReport } from '../../shared/reports';
import { Settings } from '../settings';

const turnstile = vi.hoisted(() => vi.fn(async (_el?: HTMLElement): Promise<string | undefined> => undefined));
vi.mock('../guard/turnstile', () => ({ getTurnstileToken: turnstile }));

const load = async () => {
  vi.resetModules();
  return { d: await import('./diagnostics'), f: await import('./form') };
};
beforeEach(() => {
  document.body.innerHTML = '<details><div id="host"></div></details>';
  turnstile.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('diagnostics', () => {
  it('notes errors without addresses, once in a row, and at most 10', async () => {
    const { d } = await load();
    d.noteError('error', `failed ${location.origin}/assets/a.js?key=abc:1:2 from https://other.test/x?y=1`);
    expect(d.recentErrors()).toEqual(['error: failed /assets/a.js:1:2 from <link>']);
    d.noteError('error', `failed ${location.origin}/assets/a.js?key=abc:1:2 from https://other.test/x?y=1`);
    expect(d.recentErrors()).toHaveLength(1);
    for (let i = 0; i < 20; i++) d.noteError('error', new TypeError(`e${i}`));
    expect(d.recentErrors()).toHaveLength(10);
    expect(d.recentErrors().at(-1)).toMatch(/^error: TypeError: e19/);
    expect(d.errorLine({ secret: 1 })).toBe('[object Object]');
  });

  it('listens to the page and the console', async () => {
    const { d } = await load();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    d.watchErrors();
    console.error('shader broke', { a: 1 });
    expect(log).toHaveBeenCalledWith('shader broke', { a: 1 });
    window.dispatchEvent(new ErrorEvent('error', { message: 'boom' }));
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: 'nope' }));
    document.body.dispatchEvent(new Event('webglcontextlost'));
    expect(d.recentErrors()).toEqual(['console: shader broke', 'error: boom', 'rejection: nope', 'graphics: WebGL context lost']);
  });

  it('keeps the last 8 lines said, with replies joined', async () => {
    const { d } = await load();
    d.heard('visitor', 'hi');
    d.heard('owyn', 'Hello ');
    d.heard('owyn', 'there.');
    d.heard('visitor', '');
    expect(d.recentConversation()).toEqual([{ who: 'visitor', text: 'hi' }, { who: 'owyn', text: 'Hello there.' }]);
    for (let i = 0; i < 9; i++) d.heard('visitor', String(i));
    expect(d.recentConversation()).toHaveLength(8);
  });
});

describe('describeBrowser', () => {
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15';
  it.each<[string, number, string, string, string]>([
    [mac, 0, 'Safari 26', 'macOS', 'desktop'],
    [mac, 5, 'Safari 26', 'iOS', 'tablet'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605 CriOS/143.0 Mobile/15E148 Safari/604.1', 5, 'Chrome 143', 'iOS', 'phone'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143.0.0.0 Safari/537.36 Edg/143.0', 0, 'Edge 143', 'Windows', 'desktop'],
    ['Mozilla/5.0 (Linux; Android 16; SM-X900) SamsungBrowser/29.0 Chrome/140 Safari/537.36', 5, 'Samsung Internet 29', 'Android', 'tablet'],
    ['Mozilla/5.0 (Linux; Android 16; Pixel) Chrome/143 Mobile Safari/537.36', 5, 'Chrome 143', 'Android', 'phone'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0', 0, 'Firefox 146', 'Linux', 'desktop'],
    ['Mozilla/5.0 (X11; CrOS x86_64) Chrome/143', 0, 'Chrome 143', 'ChromeOS', 'desktop'],
    ['curl', 0, 'Other', 'Other', 'desktop'],
  ])('%s (%i)', async (ua, touch, browser, os, device) => expect((await load()).f.describeBrowser(ua, touch)).toEqual({ browser, os, device }));
});

describe('form', () => {
  async function mount(answer: unknown = { state: 'filed', url: 'https://github.com/o/r/issues/4' }, o: { operator?: boolean; search?: string; webgpu?: boolean; app?: () => Record<string, string> } = {}) {
    const { d, f } = await load();
    d.heard('visitor', 'where are you from');
    d.heard('owyn', 'Seattle.');
    d.noteError('error', 'boom');
    const post = vi.fn(async (_url: string, _init: RequestInit) => (answer instanceof Error ? Promise.reject(answer) : Response.json(answer)));
    vi.stubGlobal('fetch', post);
    const host = document.getElementById('host')!;
    const canvas = document.createElement('canvas');
const webgl = { RENDERER: 1, getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 2 }), getParameter: (p: number) => (p === 2 ? 'ANGLE (Apple, M4 @ [x])' : 'WebKit') };
    const webgpu = { getConfiguration: () => ({ device: { adapterInfo: { vendor: 'apple', architecture: 'metal-3', description: '' } } }) };
    canvas.getContext = ((kind: string) => (kind === (o.webgpu ? 'webgpu' : 'webgl2') ? (o.webgpu ? webgpu : webgl) : null)) as never;
    document.body.append(Object.assign(document.createElement('div'), { id: 'canvas-container' }));
    document.getElementById('canvas-container')!.append(canvas);
    const handle = f.mountReportForm(host, { operator: !!o.operator, store: new Settings({ search: o.search ?? '?tier=low&secret=abc&preset=%7B%22a%22%3A1%7D', storage: null }), app: o.app ?? (() => ({ tier: 'low', state: 'idle', scene: 'a b' })) });
    const $ = <T extends HTMLElement>(s: string) => host.querySelector<T>(s)!;
    const submit = async (text = 'It froze') => {
      $<HTMLTextAreaElement>('#report-text').value = text;
      $('form').dispatchEvent(new Event('submit', { cancelable: true }));
      await vi.waitFor(() => expect($<HTMLButtonElement>('button[type=submit]').disabled).toBe(false));
    };
    const sent = () => JSON.parse(String(post.mock.calls[0]![1].body)) as ProblemReport;
    return { handle, d, $, post, submit, sent, preview: () => $('#report-preview pre').textContent! };
  }

  it('names the graphics chip under WebGPU, whose canvas has no WebGL', async () => {
    const { submit, sent } = await mount(undefined, { webgpu: true });
    await submit();
    expect(sent().context).toMatchObject({ renderer: 'webgpu', gpu: 'apple metal-3' });
  });

  it('says it is public, and sends what the preview shows and no conversation by default', async () => {
    const { $, submit, sent, preview } = await mount();
    expect($('#report-public').textContent).toContain('This is public');
    expect(preview()).toContain('URL settings: tier=low');
    expect(preview()).toContain('error: boom');
    expect(preview()).not.toMatch(/Seattle|secret|"a"/);
    await submit();
    expect(sent()).toMatchObject({ description: 'It froze', category: 'other', params: { tier: 'low' }, errors: ['error: boom'], context: { renderer: 'webgl2', gpu: 'ANGLE (Apple, M4 x )', tier: 'low', state: 'idle' } });
    expect(sent()).not.toHaveProperty('conversation');
    expect(sent().context).not.toHaveProperty('scene');
    expect($('.report-status a').getAttribute('href')).toBe('https://github.com/o/r/issues/4');
    expect($<HTMLTextAreaElement>('#report-text').value).toBe('');
  });

  it('adds the conversation as shown when asked to, not what is said later', async () => {
    const { d, $, submit, sent, preview } = await mount({ state: 'queued', removed: ['conversation'] });
    $<HTMLInputElement>('#report-talk').click();
    expect($<HTMLDetailsElement>('#report-preview').open).toBe(true);
    expect(preview()).toContain('You: where are you from\nOwyn (AI): Seattle.');
    d.heard('visitor', 'a secret');
    await submit();
    expect(sent().conversation).toEqual([{ who: 'visitor', text: 'where are you from' }, { who: 'owyn', text: 'Seattle.' }]);
    expect($('.report-status').textContent).toMatch(/posted shortly.*conversation was left out/);
    expect($<HTMLInputElement>('#report-talk').checked).toBe(false);
  });

  it('keeps the text when refused or offline, and sends nothing without text', async () => {
    const refused = await mount({ error: 'Slow down.' });
    await refused.submit('  ');
    expect(refused.post).not.toHaveBeenCalled();
    await refused.submit();
    expect(refused.$('.report-status').textContent).toBe('Slow down.');
    expect(refused.$<HTMLTextAreaElement>('#report-text').value).toBe('It froze');
    const offline = await mount(new Error('offline'));
    await offline.submit();
    expect(offline.$('.report-status').textContent).toContain("couldn't be sent");
  });

  it('fills in what was told to Owyn, but not over what the visitor wrote', async () => {
    const { handle, $ } = await mount();
    handle.fill('The mouth froze.');
    handle.fill('Something else.');
    expect($<HTMLTextAreaElement>('#report-text').value).toBe('The mouth froze.');
  });

  it('takes the details again for a report made from the page\'s numbers, and sets what it is about', async () => {
    const app = { tier: 'mid' };
    const { handle, $ } = await mount(undefined, { app: () => app });
    app.tier = 'low';
    handle.fill('fps 60', 'slow');
    expect($<HTMLSelectElement>('#report-category').value).toBe('slow');
    expect($('#report-preview pre').textContent).toContain('tier: low');
    expect($<HTMLTextAreaElement>('#report-text').value).toBe('fps 60');
  });

  it('sends a Turnstile token, or the operator code instead', async () => {
    turnstile.mockResolvedValue('tok');
    const visitor = await mount();
    await visitor.submit();
    expect(visitor.sent().turnstileToken).toBe('tok');
    expect(turnstile).toHaveBeenCalledWith(visitor.$('.report-check-host'));
    const op = await mount(undefined, { operator: true });
    op.$<HTMLInputElement>('#report-code').value = 'code';
    await op.submit();
    expect(op.sent()).not.toHaveProperty('turnstileToken');
    expect(op.post.mock.calls[0]![1].headers).toMatchObject({ authorization: 'Bearer code' });
  });
});

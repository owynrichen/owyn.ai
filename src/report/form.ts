// The "Report a problem" form in the hidden panel (docs/architecture/problem-reports.md). It says the report is public, shows
// everything that will be sent, and adds the conversation only when the box is ticked.
import { REPORT_CATEGORIES, REPORT_CONTEXT, REPORT_LIMITS, REPORT_PARAM, type ProblemReport, type ReportAnswer, type ReportCategory, type ReportContext } from '../../shared/reports';
import { getTurnstileToken } from '../guard/turnstile';
import { formatValue, SETTINGS, type Settings } from '../settings';
import { recentConversation, recentErrors } from './diagnostics';

declare const __BUILD_SHA__: string;

export type FormOptions = {
  operator: boolean;
  store: Settings;
  /** the app's part of the context */
  app: () => Record<string, string>;
};

/** Browser family and major version, system and kind of device: no more of the user agent than that. */
export function describeBrowser(ua: string, touch: number): { browser: string; os: string; device: string } {
  const v = (re: RegExp) => re.exec(ua)?.[1];
  const found: Array<[string, string | undefined]> = [
    ['Edge', v(/Edg(?:A|iOS)?\/(\d+)/)],
    ['Samsung Internet', v(/SamsungBrowser\/(\d+)/)],
    ['Firefox', v(/(?:Firefox|FxiOS)\/(\d+)/)],
    ['Chrome', v(/(?:Chrome|CriOS)\/(\d+)/)],
    ['Safari', v(/Version\/(\d+).*Safari/)],
  ];
  const [name, version] = found.find(([, n]) => n) ?? ['Other', ''];
  // an iPad says it is a Mac
  const pad = /iPad/.test(ua) || (/Macintosh/.test(ua) && touch > 1);
  const os = pad || /iPhone|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /CrOS/.test(ua) ? 'ChromeOS' : /Windows/.test(ua) ? 'Windows' : /Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Other';
  const device = pad || (os === 'Android' && !/Mobile/.test(ua)) ? 'tablet' : os === 'iOS' || os === 'Android' ? 'phone' : 'desktop';
  return { browser: `${name} ${version}`.trim(), os, device };
}

const tidy = (name: string) => name.replace(/[^\w .,()/+-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

function graphics(): { renderer: string; gpu?: string } {
  // asking for the context the page already draws with returns that one
  const canvas = document.querySelector<HTMLCanvasElement>('#canvas-container canvas');
  const gl2 = canvas?.getContext('webgl2');
  const gl = gl2 ?? canvas?.getContext('webgl');
  if (!gl) {
    const gpu = (canvas?.getContext('webgpu') as GPUCanvasContext | null)?.getConfiguration?.()?.device.adapterInfo;
    return gpu ? { renderer: 'webgpu', gpu: tidy([gpu.vendor, gpu.architecture, gpu.description].join(' ')) } : { renderer: 'other' };
  }
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
  return { renderer: gl2 ? 'webgl2' : 'webgl', gpu: tidy(name) };
}

export function collectContext(app: Record<string, string>): ReportContext {
  const all: Record<string, string | undefined> = {
    build: typeof __BUILD_SHA__ === 'undefined' ? 'dev' : __BUILD_SHA__,
    ...describeBrowser(navigator.userAgent, navigator.maxTouchPoints),
    viewport: `${innerWidth}x${innerHeight} @${Number(devicePixelRatio.toFixed(2))}`,
    ...graphics(),
    ...app,
  };
  return Object.fromEntries(Object.entries(REPORT_CONTEXT).flatMap(([k, re]) => (all[k] !== undefined && re.test(all[k]) ? [[k, all[k]]] : [])));
}

/** Settings that came from the address, by name; anything else in the address is never sent. */
export function urlSettings(store: Settings): Record<string, string> {
  const out: Array<[string, string]> = [];
  for (const d of SETTINGS) {
    if (store.source(d.key) !== 'url') continue;
    const value = formatValue(d, store.get(d.key));
    if (REPORT_PARAM.name.test(d.url[0]!) && REPORT_PARAM.value.test(value)) out.push([d.url[0]!, value]);
  }
  return Object.fromEntries(out.slice(0, REPORT_LIMITS.params));
}

const previewText = (r: ProblemReport) =>
  [
    ...Object.entries(r.context).map(([k, v]) => `${k}: ${v}`),
    ...(Object.keys(r.params).length ? [`URL settings: ${Object.entries(r.params).map(([k, v]) => `${k}=${v}`).join(' ')}`] : []),
    ...(r.errors.length ? ['', 'Recent errors:', ...r.errors] : []),
    ...(r.conversation?.length ? ['', 'Recent conversation:', ...r.conversation.map((l) => `${l.who === 'owyn' ? 'Owyn (AI)' : 'You'}: ${l.text}`)] : []),
  ].join('\n');

/**
 * `fill` puts text in the form, unless the visitor has already written there. With a category it is a report made from the
 * page's own numbers: the details are taken again, so they are of the same moment.
 */
export function mountReportForm(host: HTMLElement, o: FormOptions): { fill(words: string, about?: ReportCategory): void } {
  host.innerHTML = `
    <form class="report-form">
      <p id="report-public"><strong>This is public.</strong> Your report is posted on GitHub, where anyone can read it. Leave out names, contact details and anything private.</p>
      <label for="report-text">What went wrong?</label>
      <textarea id="report-text" rows="5" maxlength="${REPORT_LIMITS.description}" required aria-describedby="report-public"></textarea>
      <label class="row"><span>About</span>
        <select id="report-category">${Object.entries(REPORT_CATEGORIES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
      <label class="report-check"><input type="checkbox" id="report-talk" /> <span>Also publish what Owyn and I just said (text only, see below)</span></label>
      ${o.operator ? '<label for="report-code">Operator code</label><input type="password" id="report-code" autocomplete="current-password" required />' : ''}
      <details id="report-preview"><summary>What will be sent with it</summary><pre></pre></details>
      <div class="report-check-host"></div>
      <button type="submit">Post publicly</button>
      <p class="report-status" role="status"></p>
    </form>`;
  const $ = <T extends HTMLElement>(s: string) => host.querySelector<T>(s)!;
  const form = $<HTMLFormElement>('form');
  const text = $<HTMLTextAreaElement>('#report-text');
  const category = $<HTMLSelectElement>('#report-category');
  const talk = $<HTMLInputElement>('#report-talk');
  const send = $<HTMLButtonElement>('button[type=submit]');
  const status = $('.report-status');
  category.value = 'other';

  let report!: ProblemReport;
  // taken when shown and sent as shown: nothing said after the box was ticked goes along
  const refresh = () => {
    const conversation = talk.checked ? recentConversation() : [];
    report = { description: '', category: 'other', context: collectContext(o.app()), params: urlSettings(o.store), errors: recentErrors(), ...(conversation.length ? { conversation } : {}) };
    $('#report-preview pre').textContent = previewText(report);
  };
  refresh();
  talk.addEventListener('change', () => {
    refresh();
    if (talk.checked) $<HTMLDetailsElement>('#report-preview').open = true;
  });
  host.closest('details')?.addEventListener('toggle', (e) => (e.currentTarget as HTMLDetailsElement).open && refresh());

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const description = text.value.trim();
    if (!description || send.disabled) return;
    send.disabled = true;
    status.textContent = 'Sending...';
    try {
      const turnstileToken = o.operator ? undefined : await getTurnstileToken($('.report-check-host'));
      const res = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(o.operator ? { authorization: `Bearer ${$<HTMLInputElement>('#report-code').value.trim()}` } : {}) },
        body: JSON.stringify({ ...report, description, category: category.value as ReportCategory, ...(turnstileToken ? { turnstileToken } : {}) } satisfies ProblemReport),
        signal: AbortSignal.timeout(30_000),
      });
      const answer = (await res.json()) as ReportAnswer;
      if ('error' in answer) {
        status.textContent = answer.error;
        return;
      }
      status.textContent = answer.state === 'filed' ? 'Thank you! Your report is posted. ' : 'Thank you! GitHub is slow right now, so your report will be posted shortly. ';
      if (answer.removed?.includes('conversation')) status.append("The conversation was left out: it couldn't be published. ");
      if (answer.url?.startsWith('https://github.com/')) status.append(Object.assign(document.createElement('a'), { href: answer.url, target: '_blank', rel: 'noopener', textContent: 'See it on GitHub' }));
      text.value = '';
      talk.checked = false;
      refresh();
    } catch {
      status.textContent = "The report couldn't be sent. Your text is still here, so you can try again.";
    } finally {
      send.disabled = false;
    }
  });
  return {
    fill: (words, about) => {
      if (about) {
        category.value = about;
        refresh();
      }
      if (!text.value.trim()) text.value = words.slice(0, REPORT_LIMITS.description);
    },
  };
}

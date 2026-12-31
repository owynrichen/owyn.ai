// The Settings menu inside the hidden panel, rendered from the registry: grouped sections with toggles, sliders and
// selects, help text, "on reload" badges, per-group and global reset, and "copy URL with these settings".
import { compassSvg } from '../compass';
import { GROUPS, SETTINGS, type GroupId, type NumberDef, type SettingDef, type SettingValue } from './registry';
import type { Settings } from './store';

export type MenuOptions = {
  /** the live value behind an "auto" setting (e.g. the server's hangover), to place its slider */
  current?: (key: string) => number | undefined;
  reload?: () => void;
  copy?: (text: string) => Promise<void>;
  /** the options of a `choices` setting (e.g. the head models), fetched once */
  choices?: (key: string) => Promise<ReadonlyArray<{ value: string; label: string }>>;
  /** buttons at the end of a group (e.g. View > Reset view) */
  actions?: Partial<Record<GroupId, ReadonlyArray<{ id: string; label: string; run: () => void }>>>;
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function visible(s: Settings, d: SettingDef): boolean {
  if (d.devOnly && !s.dev) return false;
  if (d.needs && s.get(d.needs) !== true) return false;
  return !!d.public || s.unlocked;
}

function fmt(d: SettingDef, v: SettingValue): string {
  if (v === null) return 'auto';
  if (d.type === 'number') return `${v}${d.unit ? ` ${d.unit}` : ''}`;
  return String(v);
}

export class SettingsMenu {
  readonly el: HTMLElement;
  private status: HTMLElement;
  private options = new Map<string, ReadonlyArray<{ value: string; label: string }>>();
  constructor(
    private s: Settings,
    host: HTMLElement,
    private o: MenuOptions = {},
  ) {
    this.el = document.createElement('div');
    this.el.className = 'settings';
    host.append(this.el);
    this.status = document.createElement('p');
    this.render();
    s.on('*', () => this.sync());
    for (const d of SETTINGS) {
      if (d.type !== 'string' || !d.choices || !o.choices) continue;
      void o.choices(d.key).then((list) => {
        this.options.set(d.key, list);
        this.fill(d);
      });
    }
  }

  private fill(d: SettingDef) {
    const el = this.el.querySelector<HTMLSelectElement>(`select[data-key="${d.key}"]`);
    const list = this.options.get(d.key);
    if (!el || !list) return;
    el.innerHTML = list.map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('');
    this.sync();
  }

  render() {
    const s = this.s;
    const groups = GROUPS.map((g) => {
      const defs = SETTINGS.filter((d) => d.group === g.id && visible(s, d));
      if (!defs.length) return '';
      return `<details class="set-group" data-group="${g.id}"${g.id === 'voice' ? ' open' : ''}>
        <summary>${esc(g.label)}</summary>
        ${defs.map((d) => this.row(d)).join('')}
        ${(this.o.actions?.[g.id] ?? []).map((a) => `<button type="button" class="set-reset" data-action="${esc(a.id)}">${esc(a.label)}</button>`).join('')}
        <button type="button" class="set-reset" data-reset="${g.id}">Reset ${esc(g.label.toLowerCase())}${this.o.actions?.[g.id] ? ' settings' : ''}</button>
      </details>`;
    }).join('');
    this.el.innerHTML = `
      ${groups}
      <div class="set-reload" hidden role="status"><span>Some changes apply on reload.</span> <button type="button" data-act="reload">Reload</button></div>
      <label class="set-row set-adv"><span>Advanced settings<small>Developer and debug settings (also with ?debug=1).</small></span>
        <input type="checkbox" id="set-advanced" role="switch" ${s.unlocked ? 'checked' : ''} ${s.get('debug') === true && !s.advanced ? 'disabled' : ''} /></label>
      <div class="set-actions">
        <button type="button" data-act="copy">Copy URL with these settings</button>
        <button type="button" data-act="reset-all">Reset all</button>
      </div>
      <input class="set-url" id="set-url" readonly hidden aria-label="URL with these settings" />
      <p class="set-status" role="status" aria-live="polite"></p>`;
    this.status = this.el.querySelector('.set-status')!;
    for (const d of SETTINGS) this.fill(d);
    this.wire();
    this.sync();
  }

  private row(d: SettingDef): string {
    const id = `set-${d.key}`;
    const help = `${id}-help`;
    const badge = `${d.apply === 'reload' ? '<span class="badge">on reload</span>' : ''}<span class="badge url" data-url hidden>from URL</span>`;
    const label = `<label for="${id}">${esc(d.label)}${badge}</label>`;
    const desc = `<small id="${help}">${esc(d.help)}</small>`;
    const aria = `aria-describedby="${help}" data-key="${d.key}" id="${id}"`;
    let control = '';
    if (d.type === 'bool' && d.default !== null) control = `<input type="checkbox" role="switch" ${aria} />`;
    else if (d.type === 'bool') control = `<select ${aria}><option value="">Auto</option><option value="1">On</option><option value="0">Off</option></select>`;
    else if (d.type === 'enum')
      control = `<select ${aria}>${d.default === null ? '<option value="">Auto</option>' : ''}${d.options.map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('')}</select>`;
    else if (d.type === 'number')
      control = `<span class="set-num"><input type="range" min="${d.min}" max="${d.max}" step="${d.step}" ${aria} /><output for="${id}"></output>${d.widget === 'compass' ? `<button type="button" class="set-compass" data-compass="${d.key}" aria-label="${esc(d.label)}: click to aim"></button>` : ''}${d.default === null ? `<button type="button" class="set-auto" data-auto="${d.key}" aria-label="${esc(d.label)}: back to auto">auto</button>` : ''}</span>`;
    else if (d.choices) control = `<select ${aria}><option value="${esc(String(this.s.get(d.key) ?? ''))}">${esc(String(this.s.get(d.key) ?? ''))}</option></select>`;
    else control = `<input type="text" spellcheck="false" autocomplete="off" ${aria} placeholder="auto" />`;
    return `<div class="set-row" data-row="${d.key}"><div class="set-text">${label}${desc}</div>${control}</div>`;
  }

  private wire() {
    for (const el of this.el.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-key]')) {
      const d = SETTINGS.find((x) => x.key === el.dataset.key)!;
      const ev = d.type === 'number' ? 'input' : 'change';
      el.addEventListener(ev, () => this.s.set(d.key, this.read(d, el)));
    }
    for (const a of Object.values(this.o.actions ?? {}).flat()) this.el.querySelector(`[data-action="${a.id}"]`)?.addEventListener('click', () => a.run());
    this.el.querySelectorAll<HTMLButtonElement>('[data-compass]').forEach((b) =>
      b.addEventListener('click', (e) => {
        const r = b.getBoundingClientRect();
        const dx = e.clientX - (r.left + r.width / 2);
        const dy = e.clientY - (r.top + r.height / 2);
        if (Math.hypot(dx, dy) < 3) return;
        const d = SETTINGS.find((x) => x.key === b.dataset.compass)! as NumberDef;
        this.s.set(d.key, Math.round((Math.atan2(dx, dy) * 180) / Math.PI / d.step) * d.step);
      }),
    );
    this.el.querySelectorAll<HTMLButtonElement>('[data-auto]').forEach((b) => b.addEventListener('click', () => this.s.reset(b.dataset.auto!)));
    this.el.querySelectorAll<HTMLButtonElement>('[data-reset]').forEach((b) =>
      b.addEventListener('click', () => {
        this.s.resetGroup(b.dataset.reset as never);
        this.say('Reset.');
      }),
    );
    this.el.querySelector('#set-advanced')!.addEventListener('change', (e) => {
      this.s.setAdvanced((e.target as HTMLInputElement).checked);
      const open = [...this.el.querySelectorAll<HTMLDetailsElement>('details[open]')].map((x) => x.dataset.group);
      this.render();
      for (const g of open) this.el.querySelector<HTMLDetailsElement>(`details[data-group="${g}"]`)?.setAttribute('open', '');
      this.el.querySelector<HTMLInputElement>('#set-advanced')?.focus();
    });
    this.el.querySelector('[data-act="reload"]')!.addEventListener('click', () => (this.o.reload ?? (() => location.reload()))());
    this.el.querySelector('[data-act="reset-all"]')!.addEventListener('click', () => {
      this.s.resetAll();
      this.say('All settings reset.');
    });
    this.el.querySelector('[data-act="copy"]')!.addEventListener('click', async () => {
      const url = this.s.shareUrl(location.origin + location.pathname);
      const box = this.el.querySelector<HTMLInputElement>('#set-url')!;
      box.value = url;
      box.hidden = false;
      try {
        await (this.o.copy ?? ((t) => navigator.clipboard.writeText(t)))(url);
        this.say('URL copied.');
      } catch {
        box.select();
        this.say('Copy the URL from the box.');
      }
    });
  }

  private read(d: SettingDef, el: HTMLInputElement | HTMLSelectElement): SettingValue {
    if (d.type === 'bool' && d.default !== null) return (el as HTMLInputElement).checked;
    if (d.type === 'bool') return el.value === '' ? null : el.value === '1';
    if (d.type === 'number') return Number(el.value);
    return el.value === '' ? null : el.value;
  }

  private say(t: string) {
    this.status.textContent = t;
  }

  /** Puts every control in step with the store. */
  sync() {
    for (const el of this.el.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-key]')) {
      const d = SETTINGS.find((x) => x.key === el.dataset.key)!;
      const v = this.s.get(d.key);
      if (d.type === 'bool' && d.default !== null) (el as HTMLInputElement).checked = v === true;
      else if (d.type === 'bool') el.value = v === null ? '' : v ? '1' : '0';
      else if (d.type === 'number') {
        const cur = v ?? this.o.current?.(d.key) ?? (d.min + d.max) / 2;
        if (document.activeElement !== el) el.value = String(cur);
        const out = el.parentElement!.querySelector('output')!;
        out.textContent = v === null ? `auto${this.o.current?.(d.key) !== undefined ? ` (${fmt(d, this.o.current(d.key)!)})` : ''}` : fmt(d, v);
        el.setAttribute('aria-valuetext', out.textContent);
        const dial = el.parentElement!.querySelector<HTMLButtonElement>('.set-compass');
        if (dial) dial.innerHTML = compassSvg(Number(cur));
        const auto = el.parentElement!.querySelector<HTMLButtonElement>('.set-auto');
        if (auto) auto.hidden = v === null;
      } else {
        const want = v === null ? '' : String(v);
        if (el instanceof HTMLSelectElement && d.type === 'string' && ![...el.options].some((o) => o.value === want)) el.add(new Option(want, want));
        el.value = want;
      }
      const row = this.el.querySelector<HTMLElement>(`[data-row="${d.key}"]`)!;
      row.querySelector<HTMLElement>('[data-url]')!.hidden = this.s.source(d.key) !== 'url';
      row.classList.toggle('inactive', !this.s.effective(d));
    }
    this.el.querySelector<HTMLElement>('.set-reload')!.hidden = this.s.pending.size === 0;
  }
}

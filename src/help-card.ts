// The list of what he can be asked, on screen for a while (docs/architecture/voice-commands.md#help). Built from the
// same registry as his spoken summary (shared/command-registry.ts).
import { COMMANDS, examples, HELP_HEADING, helpGroups, type Command } from '../shared/command-registry';

/** how long it stays, ms; reading it (scrolling, pointing at it) starts the time again */
export const HELP_MS = 15_000;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: Node[]) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};

export class HelpCard {
  readonly root: HTMLElement;
  private body: HTMLElement;
  private close: HTMLButtonElement;
  private timer = 0;
  private back: HTMLElement | null = null;

  constructor(parent: HTMLElement = document.body) {
    this.close = el('button', { type: 'button', className: 'help-close', textContent: '×' });
    this.close.setAttribute('aria-label', 'Close the list');
    this.body = el('div', { className: 'help-groups' });
    const title = el('h2', { id: 'help-title', textContent: HELP_HEADING });
    this.root = el('div', { id: 'help-card', className: 'help-card', hidden: true, tabIndex: -1 }, el('div', { className: 'help-head' }, title, this.close), this.body);
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-labelledby', 'help-title');
    parent.append(this.root);
    // a tap anywhere puts it away; a drag (scrolling it) is no click
    document.addEventListener('click', () => this.hide());
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.open) return;
      e.stopImmediatePropagation();
      this.hide();
    }, true);
    for (const type of ['scroll', 'pointermove', 'pointerdown', 'keydown'] as const) this.root.addEventListener(type, () => this.wait(), { capture: true, passive: true });
  }

  get open() {
    return !this.root.hidden;
  }

  /** `ids`: the commands to list (as the server said them, or those that work here); `focus`: opened by hand */
  show(ids: string[], focus = false) {
    const commands: Command[] = COMMANDS.filter((c) => ids.includes(c.id));
    this.body.replaceChildren(...helpGroups(commands).map((g) =>
      el('section', {}, el('h3', { textContent: g.title }), el('ul', {}, ...g.commands.map((c) =>
        el('li', {}, el('strong', { textContent: examples(c) }), el('span', { textContent: c.description })))))));
    this.back = focus ? (document.activeElement as HTMLElement | null) : null;
    this.root.hidden = false;
    this.root.scrollTop = 0;
    if (focus) this.root.focus({ preventScroll: true });
    this.wait();
  }

  hide() {
    if (!this.open) return;
    clearTimeout(this.timer);
    const had = this.root.contains(document.activeElement);
    this.root.hidden = true;
    if (had) this.back?.focus({ preventScroll: true });
  }

  private wait() {
    if (!this.open) return;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.hide(), HELP_MS);
  }
}

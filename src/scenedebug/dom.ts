// The scene debug editor's small DOM builders.
export type El = HTMLElement;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { dataset?: Record<string, string> } = {}, ...kids: (El | string)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  const { dataset, ...rest } = props;
  Object.assign(el, rest);
  if (dataset) Object.assign(el.dataset, dataset);
  el.append(...kids);
  return el;
}

export function section(title: string, ...kids: El[]) {
  return h('details', { open: true, className: 'sd-section' }, h('summary', { textContent: title }), ...kids);
}
export function row(...kids: El[]) {
  return h('div', { className: 'sd-row' }, ...kids);
}
export function label(text: string, el: El) {
  return h('label', { className: 'sd-label' }, h('span', { textContent: text }), el);
}
export function btn(text: string, fn: () => void) {
  const b = h('button', { type: 'button', textContent: text });
  b.addEventListener('click', fn);
  return b;
}
export function input(type: string, value: string, fn: (v: string) => void) {
  const i = h('input', { type, value });
  i.addEventListener('input', () => fn(i.value));
  return i;
}
export function slider(min: number, max: number, step: number, value: number, fn: (v: number) => void, fmt: (v: number) => string = (v) => String(+v.toFixed(4))) {
  const i = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value) });
  const out = h('output', { textContent: fmt(value) });
  i.addEventListener('input', () => {
    out.textContent = fmt(+i.value);
    fn(+i.value);
  });
  return h('span', { className: 'sd-slider' }, i, out);
}

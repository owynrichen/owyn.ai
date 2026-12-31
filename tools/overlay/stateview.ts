// The States view of the overlay page: each face he makes beside our heads making it, side by side or under a slider. The pictures and
// states.js come from states-run.ts. Opened from disk, no network.
import { clock } from './notes.ts';
import { MEASURE_NAMES } from './measure.ts';
import type { Shot, StatesData, Zoom } from './states.ts';

const VIEWS = { side: 'Side by side', wipe: 'Wipe', overlay: 'Overlay' } as const;
type View = keyof typeof VIEWS;
const LOOKS = { skin: 'Skin', clay: 'Clay' } as const;
const ZOOMS = { auto: 'Closest', face: 'Whole face', mouth: 'Mouth', eyes: 'Eyes and brows' } as const;

const CSS = `
body{margin:0;background:#161616;color:#ddd;font:14px/1.45 system-ui,sans-serif;display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:12px;padding:12px}
button,select{font:inherit;color:inherit;background:#262626;border:1px solid #444;border-radius:5px;padding:4px 8px} button.on{background:#2f5d9b;border-color:#5b8fd8}
.row{display:flex;flex-wrap:wrap;gap:8px;align-items:center} .muted{color:#999;font-size:12px} a{color:#8ab4f8;cursor:pointer} table{border-collapse:collapse;font-size:12px;margin-top:4px} td{padding:1px 14px 1px 0}
#states{grid-column:1/-1;display:grid;grid-template-columns:210px minmax(0,1fr);gap:14px} #states nav{overflow:auto;max-height:calc(100vh - 70px)}
#states nav button{display:block;width:100%;text-align:left;margin:2px 0;border-color:transparent;background:none} #states nav button.on{background:#2f5d9b}
#states nav h2{margin:10px 0 2px 8px;color:#999;font-size:12px} .bar{position:sticky;top:0;background:#161616;z-index:2;padding:4px 0}
.shot{margin:0 0 26px} .shot h3{font-size:14px;margin:8px 0} .pics{display:flex;gap:8px} .pics figure{margin:0;flex:1 1 0;min-width:0;max-width:640px} .pics.one figure{max-width:880px}
figcaption{font-size:12px;color:#bbb;margin-top:3px} .pic{position:relative;overflow:hidden;background:#3a3a3a;border-radius:6px;touch-action:none;user-select:none} .pic div{position:absolute;inset:0} .pic img{position:absolute;max-width:none;pointer-events:none}
.pic i{position:absolute;top:0;bottom:0;width:2px;margin-left:-1px;background:#fff;pointer-events:none} .far{color:#ffab7a} #tabs{grid-column:1/-1;margin:0} [hidden]{display:none!important}
@media(max-width:900px){#states{display:block} #states nav{max-height:none;columns:2} .pics{flex-wrap:wrap} .pics figure{flex-basis:45%}}`;

/** the part of a picture shown: [x, y, w, h] in its px */
export function regionOf(s: Shot, zoom: Zoom): [number, number, number, number] {
  const [w, h] = s.size;
  if (zoom === 'face') return [0, 0, w, h];
  const [x0, y0, x1, y1] = zoom === 'mouth' ? s.mouth : s.eyes;
  // turned away, the corners come close together: the eyes' distance to the mouth keeps the size
  const tall = Math.hypot((s.mouth[0] + s.mouth[2] - s.eyes[0] - s.eyes[2]) / 2, (s.mouth[1] + s.mouth[3] - s.eyes[1] - s.eyes[3]) / 2);
  const rw = Math.min(w, zoom === 'mouth' ? Math.max(2.1 * Math.hypot(x1 - x0, y1 - y0), 1.7 * tall) : Math.max(1.5 * Math.hypot(x1 - x0, y1 - y0), 1.7 * tall));
  const rh = Math.min(h, rw * (zoom === 'mouth' ? 0.75 : 0.55));
  const fit = (c: number, size: number, max: number) => Math.max(0, Math.min(max - size, c - size / 2));
  return [fit((x0 + x1) / 2, rw, w), fit((y0 + y1) / 2 - (zoom === 'eyes' ? 0.08 * rh : 0), rh, h), rw, rh];
}

/** `play`: opens a moment of a clip in the video player, if the page has it */
export function stateView(data: StatesData, doc: Document = document, play?: (clip: string, head: string, t: number) => void) {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: Array<Node | string>): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    Object.assign(e, props);
    e.append(...kids);
    return e;
  };
  doc.head.append(el('style', { textContent: CSS }));
  const states = data.states.filter((s) => s.shots.length);
  const missing = data.states.filter((s) => !s.shots.length).map((s) => s.label);
  let [state, view, look, zoom, head, split, opacity] = [states[0]!, 'side' as View, 'skin' as keyof typeof LOOKS, 'auto' as keyof typeof ZOOMS, data.heads.at(-1)!, 0.5, 0.5];
  const short = (h: string) => h.replace(/^head-owyn-/, '');
  const [nav, list] = [el('nav'), el('div')];
  const slider = el('input', { type: 'range', min: '0', max: '1', step: '0.005', value: '0.5', oninput: () => { if (view === 'overlay') opacity = Number(slider.value); else split = Number(slider.value); slide(); } });
  const headSelect = el('select', { onchange: () => { head = headSelect.value; draw(); } }, ...data.heads.map((h) => el('option', { value: h, textContent: short(h) })));
  headSelect.value = head;
  const sliderRow = el('span', {}, el('label', {}, 'Head ', headSelect), ' ', slider);

  const choice = <T extends string>(all: Record<T, string>, get: () => T, set: (v: T) => void) => {
    const buttons = (Object.keys(all) as T[]).map((k) => el('button', { textContent: all[k], onclick: () => { set(k); mark(); draw(); } }));
    const mark = () => buttons.forEach((b, i) => b.classList.toggle('on', Object.keys(all)[i] === get()));
    mark();
    return el('span', { className: 'row' }, ...buttons);
  };
  /** one picture, cut to the region */
  const image = (file: string, s: Shot, r: number[]) => {
    const e = el('img', { src: data.dir + file, alt: '' });
    Object.assign(e.style, { width: `${(100 * s.size[0]) / r[2]!}%`, left: `${(-100 * r[0]!) / r[2]!}%`, top: `${(-100 * r[1]!) / r[3]!}%` });
    return e;
  };
  let hidden = false;
  function slide() {
    for (const o of list.querySelectorAll<HTMLElement>('.ours')) {
      o.style.clipPath = view === 'wipe' ? `inset(0 0 0 ${100 * split}%)` : '';
      o.style.opacity = hidden ? '0' : view === 'overlay' ? String(opacity) : '1';
    }
    for (const i of list.querySelectorAll<HTMLElement>('.pic i')) i.style.left = `${100 * split}%`;
    slider.value = String(view === 'overlay' ? opacity : split);
  }
  const wipeTo = (e: PointerEvent) => {
    if (view !== 'wipe' || !e.buttons) return;
    const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
    split = Math.max(0, Math.min(1, (e.clientX - b.left) / (b.width || 1)));
    slide();
  };
  function card(s: Shot) {
    const r = regionOf(s, zoom === 'auto' ? state.zoom : zoom);
    const pic = (...kids: Node[]) => {
      const e = el('div', { className: 'pic' }, ...kids);
      e.style.aspectRatio = `${r[2]} / ${r[3]}`;
      return e;
    };
    const of = (h: Shot['heads'][number]) => image(look === 'skin' && h.skin ? h.skin : h.clay, s, r);
    const how = (h: Shot['heads'][number]) => `${short(h.head)}${h.strength === null ? '' : h.strength >= 1 ? ', as far as it goes' : `, at ${Math.round(100 * h.strength)} %`}`;
    const pics = el('div', { className: `pics${view === 'side' ? '' : ' one'}` });
    if (view === 'side') pics.append(el('figure', {}, pic(image(s.his, s, r)), el('figcaption', { textContent: 'You' })), ...s.heads.map((h) => el('figure', {}, pic(of(h)), el('figcaption', { textContent: how(h) }))));
    else {
      const h = s.heads.find((x) => x.head === head)!;
      const both = pic(image(s.his, s, r), el('div', { className: 'ours' }, of(h)), ...(view === 'wipe' ? [el('i')] : []));
      both.addEventListener('pointerdown', wipeTo);
      both.addEventListener('pointermove', wipeTo);
      pics.append(el('figure', {}, both, el('figcaption', { textContent: view === 'wipe' ? `You on the left, ${how(h)} on the right` : `${how(h)} over you` })));
    }
    const title = el('h3', { textContent: `${s.title}${s.t === undefined ? '' : ` ${clock(s.t)}`}${s.word ? `, saying "${s.word}"` : ''} ` });
    if (play && s.clip) title.append(el('a', { textContent: 'open in the video', onclick: () => play(s.clip!, head, s.t!) }));
    const table = el('table', {}, el('tr', {}, ...['mm from rest', 'you', ...s.heads.map((h) => short(h.head))].map((t) => el('td', { className: 'muted', textContent: t }))),
      ...s.mm.slice(0, 7).map(([k, his, ...ours]) => el('tr', {}, el('td', { textContent: MEASURE_NAMES[k] }), el('td', { textContent: his.toFixed(1) }), ...ours.map((o) => el('td', { className: Math.abs(o - his) > 1.5 ? 'far' : '', textContent: o.toFixed(1) })))));
    return el('section', { className: 'shot' }, title, pics, ...(s.mm.length ? [table] : []));
  }
  const buttons = new Map<string, HTMLButtonElement>();
  function draw() {
    for (const [id, b] of buttons) b.classList.toggle('on', id === state.id);
    sliderRow.hidden = view === 'side';
    list.replaceChildren(...(state.note ? [el('p', { textContent: state.note })] : []), ...state.shots.map(card));
    slide();
  }
  const show = (id: string) => { state = states.find((s) => s.id === id) ?? state; draw(); };
  for (const group of new Set(states.map((s) => s.group))) {
    nav.append(el('h2', { textContent: group }));
    for (const s of states.filter((x) => x.group === group)) {
      const b = el('button', { textContent: s.label, onclick: () => show(s.id) });
      buttons.set(s.id, b);
      nav.append(b);
    }
  }
  const page = el('div', { id: 'states' }, nav, el('div', {},
    el('div', { className: 'row bar' }, choice(VIEWS, () => view, (v) => { view = v; }), choice(LOOKS, () => look, (v) => { look = v; }), choice(ZOOMS, () => zoom, (v) => { zoom = v; }), sliderRow),
    el('p', { className: 'muted', textContent: `Our head makes the same face at your head pose, through your lens, at the strength that comes closest to you. Orange: more than 1.5 mm off. ↑ ↓ next face · hold B to hide our head · drag in the picture to wipe.${missing.length ? ` Not found in any recording: ${missing.join(', ')}.` : ''}` }),
    list));
  doc.body.append(page);
  doc.addEventListener('keydown', (e) => {
    if (page.hidden || /^(TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName)) return;
    const i = states.indexOf(state);
    if (e.key === 'ArrowDown') show(states[Math.min(states.length - 1, i + 1)]!.id);
    else if (e.key === 'ArrowUp') show(states[Math.max(0, i - 1)]!.id);
    else if (e.key === 'b') { hidden = true; slide(); } else return;
    e.preventDefault();
  });
  doc.addEventListener('keyup', (e) => { if (e.key === 'b') { hidden = false; slide(); } });
  draw();
  return { show, page, state: () => ({ state: state.id, view, look, zoom, head, split, opacity }) };
}

// The overlay player: one page opened from disk, no network. Bundled by run.ts into review/video-overlay/player.js; each
// clip and head adds itself through a media/<clip>-<head>.js file. One video holds every picture of a moment side by side
// (his frame, the head alone, the head over him, both edges, per way of driving it), so the views can't drift apart.
import { clock, type Note, type NoteFile } from './notes.ts';
import { MEASURE_NAMES, MEASURES, type Gap, type Measure } from './measure.ts';

/** landmark lines drawn over the face */
const LINES = [
  [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185, 61],
  [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191, 78],
  [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246, 33],
  [362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398, 362],
  [70, 63, 105, 66, 107], [336, 296, 334, 293, 300], [168, 6, 197, 195, 5, 4, 1],
  [234, 93, 132, 58, 172, 136, 150, 149, 176, 148, 152, 377, 400, 378, 379, 365, 397, 288, 361, 323, 454],
  [205, 50, 280, 425],
];
export const POINTS = [...new Set(LINES.flat())];

export type ModeData = { id: string; label: string; lm: Array<number[] | null>; mm: Array<number[] | null>; worst: Gap[]; summary: Array<[string, string]> };
export type ClipData = {
  clip: string; title: string; head: string; fps: number; n: number; video: string; tile: [number, number]; grid: [number, number];
  words: Array<[string, number, number]>; phones: Array<[string, number, number]>;
  /** POINTS of his face as x, y, x, y... in tenths of a tile pixel, and MEASURES in mm over rest */
  lm: Array<number[] | null>; mm: Array<number[] | null>; modes: ModeData[];
};

const VIEWS = { side: 'Side by side', overlay: 'Overlay', wipe: 'Wipe', diff: 'Difference', edges: 'Edges' } as const;
type View = keyof typeof VIEWS;
const ZOOMS = { face: 'Whole face', mouth: 'Mouth', eyes: 'Eyes and brows' } as const;
type Zoom = keyof typeof ZOOMS;
/** seconds of timeline shown */
const SPAN = 6;
const KEEP = 'owyn-overlay-notes';
/** a frame's middle: seeking to its edge can show the one before */
const HALF = 0.5;

/** which tile of the video holds what (face.py compose) */
export const tileOf = (what: 'his' | 'alone' | 'over' | 'edges', mode: number) => (what === 'his' ? 0 : { alone: 2, over: 3, edges: 4 }[what] + 3 * mode);

const CSS = `
body{margin:0;background:#161616;color:#ddd;font:14px/1.45 system-ui,sans-serif;display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:12px;padding:12px}
canvas{display:block;width:100%;background:#000;border-radius:6px} #stage{max-height:56vh;object-fit:contain;touch-action:none} #time{height:190px;margin-top:8px;cursor:pointer}
.row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:6px 0} button,select,textarea,input{font:inherit;color:inherit;background:#262626;border:1px solid #444;border-radius:5px;padding:4px 8px}
button.on{background:#2f5d9b;border-color:#5b8fd8} input[type=range]{padding:0;width:150px} textarea{width:100%;box-sizing:border-box;height:64px}
aside{overflow:auto;max-height:calc(100vh - 24px)} h2{font-size:15px;margin:14px 0 4px} .muted{color:#999;font-size:12px} li{margin:4px 0} ol,ul{padding-left:28px;margin:4px 0}
a{color:#8ab4f8;cursor:pointer} table{border-collapse:collapse;font-size:12px} td{padding:1px 8px 1px 0}
@media(max-width:900px){body{display:block}}`;

export function player(clips: ClipData[], doc: Document = document) {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: Array<Node | string>): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    Object.assign(e, props);
    e.append(...kids);
    return e;
  };
  const win = doc.defaultView!;
  doc.head.append(el('style', { textContent: CSS }));
  const video = el('video', { preload: 'auto', playsInline: true });
  const stage = el('canvas', { id: 'stage' });
  const time = el('canvas', { id: 'time' });
  const [main, aside] = [el('main'), el('aside')];
  doc.body.append(main, aside);

  let clip = clips[0]!;
  let mode = 0;
  let view: View = 'overlay';
  let zoom: Zoom = 'face';
  let opacity = 0.5;
  let split = 0.5;
  let marks = false;
  let loop: { t0: number; t1: number } | null = null;
  let frame = 0;
  let measure: Measure = 'cornerUp';
  let hidden = false;

  const store = {
    get: (): Note[] => { try { return JSON.parse(win.localStorage.getItem(KEEP) ?? '[]') as Note[]; } catch { return []; } },
    set: (n: Note[]) => win.localStorage.setItem(KEEP, JSON.stringify(n)),
  };

  // drawing
  const ctx = () => stage.getContext('2d')!;
  const point = (lm: number[], id: number): [number, number] => { const i = POINTS.indexOf(id) * 2; return [lm[i]! / 10, lm[i + 1]! / 10]; };
  /** the part of a tile that is shown, following his face when zoomed */
  function region(): [number, number, number, number] {
    const [w, h] = clip.tile;
    let near: number[] | null = null;
    for (let i = frame; i >= 0 && !near; i--) near = clip.lm[i] ?? null;
    if (zoom === 'face' || !near) return [0, 0, w, h];
    const [a, b] = zoom === 'mouth' ? [point(near, 61), point(near, 291)] : [point(near, 33), point(near, 263)];
    const size = Math.min(w, h, Math.hypot(a[0] - b[0], a[1] - b[1]) * 2);
    const clampTo = (c: number, max: number) => Math.max(0, Math.min(max - size, c - size / 2));
    return [clampTo((a[0] + b[0]) / 2, w), clampTo((a[1] + b[1]) / 2 - (zoom === 'eyes' ? size * 0.08 : 0), h), size, size];
  }
  const drawTile = (g: CanvasRenderingContext2D, tile: number, r: [number, number, number, number], x: number, w: number, h: number) => {
    const [tw, th] = clip.tile;
    const cols = clip.grid[0];
    g.drawImage(video, (tile % cols) * tw + r[0], Math.floor(tile / cols) * th + r[1], r[2], r[3], x, 0, w, h);
  };
  function drawMarks(g: CanvasRenderingContext2D, lm: number[] | null | undefined, colour: string, r: number[], x: number, k: number) {
    if (!lm) return;
    g.save();
    g.beginPath();
    g.rect(x, 0, r[2]! * k, r[3]! * k);
    g.clip();
    g.strokeStyle = colour;
    g.lineWidth = 1.5;
    for (const line of LINES) {
      g.beginPath();
      line.forEach((id, i) => { const p = point(lm, id); g[i ? 'lineTo' : 'moveTo'](x + (p[0] - r[0]!) * k, (p[1] - r[1]!) * k); });
      g.stroke();
    }
    g.restore();
  }
  function draw() {
    const r = region();
    const k = zoom === 'face' ? 1 : 720 / r[3];
    const [w, h] = [Math.round(r[2] * k), Math.round(r[3] * k)];
    const side = view === 'side';
    if (stage.width !== (side ? 2 * w : w) || stage.height !== h) { stage.width = side ? 2 * w : w; stage.height = h; }
    const g = ctx();
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    const t = (what: Parameters<typeof tileOf>[0]) => tileOf(what, mode);
    const m = clip.modes[mode]!;
    if (side) {
      drawTile(g, t('his'), r, 0, w, h);
      drawTile(g, t('alone'), r, w, w, h);
    } else if (view === 'edges') drawTile(g, t('edges'), r, 0, w, h);
    else {
      drawTile(g, t('his'), r, 0, w, h);
      if (view === 'overlay') { g.globalAlpha = hidden ? 0 : opacity; drawTile(g, t('over'), r, 0, w, h); }
      if (view === 'diff') { g.globalCompositeOperation = 'difference'; drawTile(g, t('over'), r, 0, w, h); }
      if (view === 'wipe') {
        g.save();
        g.beginPath();
        g.rect(split * w, 0, w, h);
        g.clip();
        drawTile(g, t('over'), r, 0, w, h);
        g.restore();
        g.fillStyle = '#fff';
        g.fillRect(split * w - 1, 0, 2, h);
      }
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }
    if (marks) {
      drawMarks(g, clip.lm[frame], '#ff5d5d', r, 0, k);
      drawMarks(g, m.lm[frame], '#4fd8ff', r, side ? w : 0, k);
    }
    drawTime();
    status.textContent = `${clock(frame / clip.fps)} · frame ${frame} of ${clip.n - 1}${loop ? ' · looping' : ''}`;
  }
  const now = () => frame / clip.fps;
  const from = () => Math.max(0, Math.min(Math.max(0, clip.n / clip.fps - SPAN), now() - SPAN / 2));
  function drawTime() {
    const W = Math.max(600, Math.round(time.clientWidth || 900));
    const H = 190;
    if (time.width !== W) time.width = W;
    if (time.height !== H) time.height = H;
    const g = time.getContext('2d')!;
    const [a, x] = [from(), (t: number) => ((t - from()) / SPAN) * W];
    g.fillStyle = '#1d1d1d';
    g.fillRect(0, 0, W, H);
    g.font = '12px system-ui';
    g.textAlign = 'center';
    const lane = (list: Array<[string, number, number]>, y: number, h: number, fill: string) => {
      for (const [label, s, e] of list) {
        if (e < a || s > a + SPAN) continue;
        g.fillStyle = now() >= s && now() < e ? '#2f5d9b' : fill;
        g.fillRect(x(s) + 0.5, y, Math.max(1, x(e) - x(s) - 1), h);
        g.fillStyle = '#eee';
        if (x(e) - x(s) > 9) g.fillText(label, (x(s) + x(e)) / 2, y + h - 5);
      }
    };
    // the whole clip: how far off the face is, notes, and where we are
    const m = clip.modes[mode]!;
    const T = clip.n / clip.fps;
    for (const s of m.worst) { g.fillStyle = `rgba(255,110,60,${Math.min(1, s.score)})`; g.fillRect((s.t0 / T) * W, 0, Math.max(1, ((s.t1 - s.t0) / T) * W), 14); }
    g.fillStyle = '#ffd54a';
    for (const n of store.get()) if (n.clip === clip.clip) g.fillRect((n.t / T) * W - 1, 0, 3, 14);
    g.strokeStyle = '#fff';
    g.strokeRect((a / T) * W, 0.5, (SPAN / T) * W, 13);
    lane(clip.words, 18, 20, '#3a3a3a');
    lane(clip.phones, 40, 18, '#2c2c2c');
    // the chosen measure, his and ours
    const c = MEASURES.indexOf(measure);
    const [i0, i1] = [Math.floor(a * clip.fps), Math.min(clip.n - 1, Math.ceil((a + SPAN) * clip.fps))];
    const all = [...clip.mm, ...m.mm].flatMap((v) => (v ? [v[c]!] : []));
    const [lo, hi] = [Math.min(0, ...all), Math.max(1, ...all)];
    const y = (v: number) => H - 8 - ((v - lo) / (hi - lo)) * 112;
    g.fillStyle = '#444';
    g.fillRect(0, y(0), W, 1);
    for (const [curve, colour] of [[clip.mm, '#ff5d5d'], [m.mm, '#4fd8ff']] as const) {
      g.strokeStyle = colour;
      g.lineWidth = 2;
      g.beginPath();
      let pen = false;
      for (let i = i0; i <= i1; i++) { const v = curve[i]; if (!v) { pen = false; continue; } g[pen ? 'lineTo' : 'moveTo'](x(i / clip.fps), y(v[c]!)); pen = true; }
      g.stroke();
    }
    g.textAlign = 'left';
    const at = (v: number[] | null | undefined) => (v ? v[c]!.toFixed(1) : '–');
    g.fillStyle = '#ccc';
    g.fillText(`${MEASURE_NAMES[measure]}, mm: Owyn ${at(clip.mm[frame])} (red), head ${at(m.mm[frame])} (blue)`, 6, 74);
    g.fillStyle = '#fff';
    g.fillRect(x(now()), 16, 1.5, H);
  }

  // time
  function seek(f: number) {
    frame = Math.max(0, Math.min(clip.n - 1, Math.round(f)));
    video.currentTime = (frame + HALF) / clip.fps;
    draw();
  }
  const step = (d: number) => { video.pause(); seek(frame + d); };
  const toggle = () => { if (video.paused) void video.play(); else video.pause(); };
  function shown(t: number) {
    frame = Math.max(0, Math.min(clip.n - 1, Math.floor(t * clip.fps + 1e-3)));
    if (loop && !video.paused && frame / clip.fps >= loop.t1) return seek(loop.t0 * clip.fps);
    draw();
  }
  type Timed = HTMLVideoElement & { requestVideoFrameCallback?(f: (now: number, m: { mediaTime: number }) => void): void };
  const watch = () => (video as Timed).requestVideoFrameCallback?.((_, m) => { shown(m.mediaTime); watch(); });
  if ((video as Timed).requestVideoFrameCallback) watch();
  else video.addEventListener('timeupdate', () => shown(video.currentTime));
  for (const e of ['seeked', 'loadeddata']) video.addEventListener(e, draw);
  for (const e of ['play', 'pause', 'emptied']) video.addEventListener(e, () => { play.textContent = video.paused ? 'Play' : 'Pause'; });

  // controls
  const choice = <T extends string>(names: Record<T, string>, get: () => T, set: (v: T) => void) => {
    const buttons = (Object.keys(names) as T[]).map((k) => el('button', { textContent: names[k], onclick: () => { set(k); mark(); draw(); } }));
    const mark = () => buttons.forEach((b, i) => b.classList.toggle('on', Object.keys(names)[i] === get()));
    mark();
    return buttons;
  };
  const select = (options: Array<[string, string]>, value: string, on: (v: string) => void) => {
    const s = el('select', { onchange: () => on(s.value) }, ...options.map(([v, l]) => el('option', { value: v, textContent: l })));
    s.value = value;
    return s;
  };
  const play = el('button', { textContent: 'Play', onclick: toggle });
  const status = el('span', { className: 'muted' });
  const clipNames = [...new Map(clips.map((c) => [c.clip, c.title]))];
  const headSelect = select([], '', (v) => open(clips.find((c) => c.clip === clip.clip && c.head === v)!, frame));
  const modeSelect = select([], '', (v) => { mode = Number(v); lists(); draw(); });
  const clipSelect = select(clipNames, clip.clip, (v) => open(clips.find((c) => c.clip === v && c.head === clip.head) ?? clips.find((c) => c.clip === v)!, 0));
  const opacitySlider = el('input', { type: 'range', min: '0', max: '1', step: '0.01', value: String(opacity), title: 'How much of the 3D head shows', oninput: () => { opacity = Number(opacitySlider.value); draw(); } });
  const splitSlider = el('input', { type: 'range', min: '0', max: '1', step: '0.005', value: String(split), title: 'Where the picture changes over', oninput: () => { split = Number(splitSlider.value); draw(); } });
  const marksBox = el('input', { type: 'checkbox', onchange: () => { marks = marksBox.checked; draw(); } });
  const loopButton = el('button', { textContent: 'Stop looping', hidden: true, onclick: () => { loop = null; loopButton.hidden = true; draw(); } });
  const curveSelect = select(MEASURES.map((m) => [m, MEASURE_NAMES[m]]), measure, (v) => { measure = v as Measure; draw(); });
  const label = (t: string, e: Node) => el('label', {}, `${t} `, e);
  main.append(
    el('div', { className: 'row' }, label('Clip', clipSelect), label('Head', headSelect), label('Driven by', modeSelect)),
    el('div', { className: 'row' }, ...choice(VIEWS, () => view, (v) => { view = v; }), label('3D head', opacitySlider), label('Wipe', splitSlider), el('label', {}, marksBox, ' landmarks (red you, blue head)')),
    stage,
    el('div', { className: 'row' }, play, el('button', { textContent: '◀ frame', onclick: () => step(-1) }), el('button', { textContent: 'frame ▶', onclick: () => step(1) }),
      label('Speed', select([['1', '1×'], ['0.5', '½×'], ['0.25', '¼×'], ['0.1', '⅒×']], '1', (v) => { video.defaultPlaybackRate = video.playbackRate = Number(v); })), ...choice(ZOOMS, () => zoom, (v) => { zoom = v; }), loopButton, status),
    time,
    el('div', { className: 'row' }, label('Curve', curveSelect),
      el('span', { className: 'muted', textContent: 'Space play · ← → frame · hold B to hide the head · click the timeline to jump; orange marks the worst places, yellow your notes' })),
  );
  const jump = (e: PointerEvent) => {
    const b = time.getBoundingClientRect();
    const u = (e.clientX - b.left) / (b.width || 1);
    const overview = (e.clientY - b.top) / (b.height || 1) < 15 / 190;
    seek((overview ? u * (clip.n / clip.fps) : from() + u * SPAN) * clip.fps);
  };
  time.addEventListener('pointerdown', jump);
  const wipeTo = (e: PointerEvent) => {
    if (view !== 'wipe' || !e.buttons) return;
    // the canvas is letterboxed in its box
    const b = stage.getBoundingClientRect();
    const w = Math.min(b.width, (b.height * stage.width) / stage.height) || 1;
    split = Math.max(0, Math.min(1, (e.clientX - b.left - (b.width - w) / 2) / w));
    splitSlider.value = String(split);
    draw();
  };
  stage.addEventListener('pointerdown', wipeTo);
  stage.addEventListener('pointermove', wipeTo);
  doc.addEventListener('keydown', (e) => {
    if (main.hidden || /^(TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName)) return;
    if (e.key === ' ') toggle();
    else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'b') { hidden = true; draw(); }
    else return;
    e.preventDefault();
  });
  doc.addEventListener('keyup', (e) => { if (e.key === 'b') { hidden = false; draw(); } });

  // notes and the worst places
  const text = el('textarea', { placeholder: 'What is off here?' });
  const notesList = el('ul');
  const worstList = el('ol');
  const summary = el('table');
  const soundAt = (list: Array<[string, number, number]>) => list.find(([, a, b]) => now() >= a && now() < b)?.[0];
  function add() {
    if (!text.value.trim()) return;
    const m = clip.modes[mode]!;
    const near = Array.from({ length: 7 }, (_, i) => frame - 3 + i);
    // the three measures furthest apart around this moment
    const gaps = MEASURES.map((k, i) => {
      const mean = (c: Array<number[] | null>) => { const v = near.flatMap((f) => (c[f] ? [c[f]![i]!] : [])); return v.reduce((x, y) => x + y, 0) / v.length; };
      return { measure: k, his: +mean(clip.mm).toFixed(1), ours: +mean(m.mm).toFixed(1) };
    }).filter((x) => Number.isFinite(x.his - x.ours)).sort((a, b) => Math.abs(b.his - b.ours) - Math.abs(a.his - a.ours)).slice(0, 3);
    const [word, phone] = [soundAt(clip.words), soundAt(clip.phones)];
    store.set([...store.get(), { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, t: +now().toFixed(3), clip: clip.clip, head: clip.head, mode: m.id, text: text.value.trim(), ...(word ? { word } : {}), ...(phone ? { phone } : {}), gaps }]);
    text.value = '';
    lists();
    draw();
  }
  function download() {
    const file: NoteFile = { kind: 'overlay-notes', notes: store.get() };
    const url = win.URL.createObjectURL(new win.Blob([JSON.stringify(file, null, 1)], { type: 'application/json' }));
    el('a', { href: url, download: `overlay-notes-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.json` }).click();
    win.URL.revokeObjectURL(url);
  }
  function lists() {
    const m = clip.modes[mode]!;
    notesList.replaceChildren(...store.get().map((n) => el('li', {},
      el('a', { textContent: `${n.clip} ${clock(n.t)}`, onclick: () => {
        const c = clips.find((x) => x.clip === n.clip && x.head === n.head) ?? clips.find((x) => x.clip === n.clip);
        if (c && c !== clip) open(c, n.t * c.fps); else seek(n.t * clip.fps);
      } }), ` ${n.text} `, el('button', { textContent: '×', title: 'Delete this note', onclick: () => { store.set(store.get().filter((x) => x.id !== n.id)); lists(); draw(); } }))));
    worstList.replaceChildren(...m.worst.slice(0, 25).map((s) => el('li', {}, el('a', { textContent: `${clock(s.t0)} ${s.label}`, onclick: () => {
      loop = { t0: Math.max(0, s.t0 - 0.25), t1: Math.min((clip.n - 1) / clip.fps, s.t1 + 0.25) };
      loopButton.hidden = false;
      curveSelect.value = measure = s.top[0]!.measure;
      seek(loop.t0 * clip.fps);
    } }), el('div', { className: 'muted', textContent: s.top.map((g) => `${MEASURE_NAMES[g.measure]} ${g.ours} (you ${g.his})`).join(', ') }))));
    summary.replaceChildren(...m.summary.map(([a, b]) => el('tr', {}, el('td', { textContent: a }), el('td', { textContent: b }))));
  }
  aside.append(
    el('h2', { textContent: 'Notes' }),
    el('p', { className: 'muted', textContent: 'A note is kept in this browser with the moment, word and sound. Then: Download notes, and npm run overlay:import. Notes become a task that is published with the repo.' }),
    text,
    el('div', { className: 'row' }, el('button', { textContent: 'Add note here', onclick: add }), el('button', { textContent: 'Download notes', onclick: download })),
    notesList, el('h2', { textContent: 'Furthest from you' }), el('p', { className: 'muted', textContent: 'mm from rest, head (you). Click to loop it.' }), worstList, el('h2', { textContent: 'Overall' }), summary,
  );

  function open(c: ClipData, f: number) {
    clip = c;
    loop = null;
    loopButton.hidden = true;
    mode = Math.min(mode, c.modes.length - 1);
    clipSelect.value = c.clip;
    headSelect.replaceChildren(...clips.filter((x) => x.clip === c.clip).map((x) => el('option', { value: x.head, textContent: x.head })));
    headSelect.value = c.head;
    modeSelect.replaceChildren(...c.modes.map((m, i) => el('option', { value: String(i), textContent: m.label })));
    modeSelect.value = String(mode);
    const playing = !video.paused;
    video.src = c.video; // stops it, without a pause event
    lists();
    seek(f);
    if (playing) void video.play();
  }
  /** a moment of a clip, on this head or another one the clip has; false when the page hasn't got the clip */
  function openAt(id: string, head: string, t: number): boolean {
    const c = clips.find((x) => x.clip === id && x.head === head) ?? clips.find((x) => x.clip === id);
    if (c) open(c, t * c.fps);
    return !!c;
  }
  open(clip, 0);
  return { seek, openAt, pause: () => video.pause(), state: () => ({ frame, view, mode, zoom, clip: clip.clip, head: clip.head, loop }) };
}

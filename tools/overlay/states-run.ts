// The States view: every face Owyn makes, found in his videos, the phone capture and his photos, beside our heads making the same one
// at his head pose, through his lens. Method: docs/architecture/lipsync-spec.md 5.3.
//   npm run overlay:states -- [--heads b16,b17] [--take <take.json>] [--out <dir>] [--like b17] [--only grin,rest] [--clips <player folder>] [--clay]
// Needs tools/overlay/run.ts to have been over the clips with these heads: his landmarks, lens and poses come from its cache.
// --like: take lens and poses from this head's run (a new candidate that hasn't been over the clips; its forehead, nose and eye corners must be the same).
// --clips: a folder run.ts wrote a player to; its clips open in the same page, at the moment each picture is from.
// --measure: no pictures: his landmarks and each head's at rest, at the same poses, for tools/likeness/eyes.py (~/.cache/owyn-ai/overlay/eyes.json).
// Photos where he is turned take their pose from tools/likeness/nose.py once it has run (not with --measure, which nose.py starts from).
// --poses: lens and pose of photos from this file (tools/gnm/rawhead.py poses), the same for every head; it may add photos no face is found in.
// --only: these states again, the rest of the page stays. --clay: no skin pictures.
// PRIVACY: his pictures and ours in his skin go to the share only; working files to a private folder, deleted at the end. An agent reads the
// printed numbers and may open *-clay.webp, nothing else. MediaPipe sees his frames and clay, not our skin.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { eyeLookMorphs } from '../../src/gaze.ts';
import { CACHE as FIT } from '../lipsync/response.ts';
import { reviewDir } from '../rating/share.ts';
import type { Take as Capture } from '../mirror/script.ts';
import { finish, gazeOf, type Gaze, type Weights } from './drive.ts';
import { CLAY, draw, face, json, KEEP, openHead, save, shoot, type Track } from './head.ts';
import { dropMisreads, frameMap, liftAll, measure, medianFace, movement, restFrames, type Camera, type Face, type Measures, type Pose, type Pt } from './measure.ts';
import { writePlayer } from './page.ts';
import { apart, bestFrame, closest, JAWS, mix, rows, STATES, STEPS, yawOf, type Shot, type State, type StateData, type StatesData } from './states.ts';

const args = process.argv.slice(2);
const opt = (k: string, d = '') => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1]! : d);
const share = resolve(reviewDir(), '..');
const FPS = 30;
const names = opt('heads', 'b16,b17').split(',').map((h) => (h.startsWith('head-') ? h : `head-owyn-${h}`));
const like = opt('like') && (opt('like').startsWith('head-') ? opt('like') : `head-owyn-${opt('like')}`);
const only = opt('only').split(',').filter(Boolean);
const measuring = args.includes('--measure');
const clayOnly = args.includes('--clay') || measuring;
const out = resolve(opt('out') || join(reviewDir(), `${names.at(-1)}-states`));
const pictures = join(out, 'states');
const takeFile = opt('take') || join(share, 'Capture/mirror/2026-12-29/phone.take.json');

type Solved = { fy: number; poses: Pose[] };
/** what is known of a clip or photo before any head is drawn */
type Source = {
  id: string; title: string; video: string; w: number; h: number; lm: Face[]; bs: Array<Record<string, number> | null>;
  /** video frame of each step; photos have one */
  src: number[]; words: Array<[string, number, number]>; sounds: Array<[string, number, number]>; rest: number[]; mm: Array<Measures | null>;
  /** a photo's turn as its landmarks alone have it: what its title has always said */
  yaw?: number;
  solved: (head: string) => Solved; model: (head: string) => Array<number[] | null>;
};
type Job = { state: State; source: Source; k: number; crop: [number, number, number, number]; size: [number, number]; name: string; title: string; heads: Shot['heads']; his: Measures | null; ours: Measures[] };

const depths = (m: Array<number[] | null>) => m.map((p) => p?.[2] ?? 0);
const lifted = (lm: Face[], poses: Pose[], cam: Camera, z: number[]) => dropMisreads(lm.map((f, i) => f && liftAll(f, poses[i]!, cam, z))).map((f) => f && measure(f));
const present = <T,>(a: Array<T | null>) => a.filter((v): v is NonNullable<typeof v> => v !== null) as T[];

function clip(id: string, title: string, video: string, capture?: Capture): Source {
  const t = json<Track>(`${KEEP}/${id}/track.json`);
  const from = (h: string) => `${KEEP}/${id}/${like || h}`;
  const solved = (h: string) => json<Solved>(`${from(h)}-solve.json`);
  const model = (h: string) => json<Array<number[] | null>>(`${from(h)}-model3d.json`);
  const own = solved(names.at(-1)!);
  const src = frameMap(t.t, own.poses.length, FPS);
  const [lm, bs] = [src.map((i) => t.lm[i]!), src.map((i) => t.bs[i]!)];
  const quiet = capture ? src.flatMap((_, k) => (lm[k] && capture.neutral.some(([a, b]) => k / FPS >= a && k / FPS <= b) ? [k] : [])) : restFrames(bs);
  const all = lifted(lm, own.poses, { fy: own.fy, w: t.w, h: t.h }, depths(model(names.at(-1)!)));
  const mm = movement(all, medianFace(present(quiet.map((k) => all[k]!))));
  const said = id === 'reading' ? `${FIT}/script.json` : `${KEEP}/${id}.json`;
  const tiers = existsSync(said) ? json<{ tiers: Record<'words' | 'phones', { entries: Array<[number, number, string]> }> }>(said).tiers : null;
  const [words, sounds] = (['words', 'phones'] as const).map((k) => (tiers?.[k]?.entries ?? []).map(([a, b, w]): [string, number, number] => [w, a, b])) as [Source['words'], Source['sounds']];
  return { id, title, video, w: t.w, h: t.h, lm, bs, src, words, sounds, rest: quiet, mm, solved, model };
}

/** his photos, each through its own lens; `model` = our head's landmarks, as found for the reading */
function photos(work: string, like0: Source): Source[] {
  const f = join(work, 'photos.json');
  face('photos', join(share, 'Head/jpg'), f);
  // tools/likeness/nose.py puts the photos where he is turned better in place
  const placed = opt('poses') || `${KEEP}/nose-poses.json`;
  const settled = !measuring && existsSync(placed) ? json<Record<string, Pose & { fy: number; lm?: Face }>>(placed) : {};
  type Photo = { file: string; w: number; h: number; focal: number; lm: Face; bs: Record<string, number> | null };
  return json<Photo[]>(f).map((p) => ({ ...p, lm: p.lm ?? settled[basename(p.file)]?.lm ?? null })).filter((p) => p.lm).map((p, i): Source => {
    const seen = new Map<string, Solved>();
    let yaw: number | undefined;
    const solved = (h: string) => {
      if (!seen.has(h)) {
        face('solve', save(join(work, 'solve-in.json'), { w: p.w, h: p.h, model: like0.model(h), lm: [p.lm], focal: p.focal }), join(work, 'solve.json'));
        const first = json<Solved>(join(work, 'solve.json'));
        const own = settled[basename(p.file)];
        yaw ??= yawOf((own?.lm ? own : first.poses[0]!).R);
        seen.set(h, own ? { fy: own.fy, poses: [own] } : first);
      }
      return seen.get(h)!;
    };
    return { id: `photo-${i}`, title: 'Photo', video: p.file, w: p.w, h: p.h, lm: [p.lm], bs: [p.bs], src: [0], words: [], sounds: [], rest: [0], mm: [null], solved, model: like0.model, get yaw() { solved(names.at(-1)!); return yaw; } };
  });
}

/** the part of the picture shown: his whole head, his eyes or his nose */
function cropOf(f: Pt[], close?: State['close']): { crop: Job['crop']; size: Job['size'] } {
  const [xs, ys] = [f.map((p) => p[0]), f.map((p) => p[1])];
  const tall = Math.max(...ys) - Math.min(...ys);
  const size: [number, number] = close === 'eyes' ? [1200, 720] : close?.startsWith('eye-') ? [1000, 720] : [720, 900];
  if (close === 'nose') {
    const w = 0.5 * tall;
    return { crop: [(f[168]![0] + f[2]![0]) / 2 - w / 2, (f[168]![1] + f[2]![1]) / 2 - 0.6 * w, w, 1.25 * w], size };
  }
  if (close === 'eye-left' || close === 'eye-right') {
    const [a, b] = close === 'eye-left' ? [f[362]!, f[263]!] : [f[33]!, f[133]!];
    const w = 0.34 * tall, h = (w * size[1]) / size[0];
    return { crop: [(a[0] + b[0]) / 2 - w / 2, (a[1] + b[1]) / 2 - 0.55 * h, w, h], size };
  }
  const [cx, cy] = close ? [(f[33]![0] + f[263]![0]) / 2, (f[33]![1] + f[263]![1]) / 2 - 0.02 * tall] : [(Math.min(...xs) + Math.max(...xs)) / 2, Math.min(...ys) + 0.44 * tall];
  const w = close ? 0.92 * tall : 1.36 * tall;
  return { crop: [cx - w / 2, cy - (w * size[1]) / size[0] / 2, w, (w * size[1]) / size[0]], size };
}

/** which photo shows which face: against the resting distances the videos gave */
function stateOfPhoto(m: Measures, rest: Measures): string {
  const [gap, up, wide] = [m.lipGap - rest.lipGap, m.cornerUp - m.upperLip - (rest.cornerUp - rest.upperLip), m.width - rest.width];
  if (gap > 4 && (up > 2 || wide > 4)) return 'grin';
  if (gap > 2 && (up > 1 || wide > 3)) return 'smile';
  if (gap < 1.5 && (up > 1.5 || wide > 4)) return 'shut-smile';
  return 'rest';
}

function pick(clips: Source[], shots: Source[], capture: Capture | null): Job[] {
  const jobs: Job[] = [];
  const add = (state: State, source: Source, k: number, title: string) => {
    if (only.length && !only.includes(state.id)) return;
    const { crop, size } = cropOf(source.lm[k]!, state.close);
    jobs.push({ state, source, k, crop, size, title, name: `${state.id}-${source.id}-${k}`, heads: [], his: source.mm[k]!, ours: [] });
  };
  for (const s of STATES) for (const c of clips) {
    if (s.close === 'nose') continue;
    if (!s.keys.length) {
      // the quiet moment closest to all of them
      const calm = c.rest.filter((k) => c.mm[k]).sort((a, b) => Object.values(c.mm[a]!).reduce((x, v) => x + v * v, 0) - Object.values(c.mm[b]!).reduce((x, v) => x + v * v, 0))[0];
      if (calm !== undefined) add(s, c, calm, c.title);
      continue;
    }
    if (s.sounds) {
      // the longest one, in its middle
      const said = c.id === 'reading' ? c.sounds.filter(([p, a, b]) => s.sounds!.includes(p.replace(/\d/, '')) && c.mm[Math.round(((a + b) / 2) * FPS)]).sort((x, y) => y[2] - y[1] - (x[2] - x[1]))[0] : undefined;
      if (said) add(s, c, Math.round(((said[1] + said[2]) / 2) * FPS), c.title);
      continue;
    }
    const held = c.id === 'capture' && s.item && capture ? capture.segments.filter((x) => x.id === s.item) : [];
    if (held.length) {
      const seg = held.find((x) => !x.quick) ?? held[0]!;
      const [a, b] = [Math.ceil(seg.hold[0] * FPS), Math.floor(seg.hold[1] * FPS)];
      const best = s.moves.length ? bestFrame(s, c.mm, a, b) : null;
      add(s, c, best?.frame ?? Math.round((a + b) / 2), `${c.title}, held on purpose${seg.note ? ' (label uncertain)' : ''}`);
    } else if (s.score) {
      const best = bestFrame(s, c.mm);
      if (best && best.score >= s.min!) add(s, c, best.frame, c.title);
    }
  }
  const byId = (id: string) => STATES.find((s) => s.id === id)!;
  const turned = (p: Source) => p.yaw ?? yawOf(p.solved(names.at(-1)!).poses[0]!.R);
  // the reading's lens is his phone's as well, and he is at rest longest there
  const read = clips.find((c) => c.id === 'reading') ?? clips[0]!;
  const own = read.solved(names.at(-1)!);
  const rest = medianFace(present(read.rest.map((k) => lifted([read.lm[k]!], [own.poses[k]!], { fy: own.fy, w: read.w, h: read.h }, depths(read.model(names.at(-1)!)))[0]!)));
  const found = shots.map((p) => {
    const s = p.solved(names.at(-1)!);
    const m = lifted(p.lm, s.poses, { fy: s.fy, w: p.w, h: p.h }, depths(p.model(names.at(-1)!)))[0];
    const yaw = turned(p);
    const id = m && p.bs[0] ? stateOfPhoto(m, rest) : 'rest';
    console.log(`${p.id}: turned ${yaw.toFixed(0)} deg, ${id}`);
    return { p, yaw, id };
  });
  const angle = (yaw: number) => (Math.abs(yaw) < 12 ? 'from the front' : `turned ${Math.abs(yaw).toFixed(0)}° to your ${yaw > 0 ? 'left' : 'right'}`);
  for (const { p, yaw, id } of found.sort((a, b) => Math.abs(a.yaw) - Math.abs(b.yaw))) {
    add(byId(id), p, 0, `Photo, ${angle(yaw)}`);
    if (p.bs[0] && p.bs[0].eyeBlinkLeft! < 0.5) for (const id of ['eyes', 'eye-left', 'eye-right']) add(byId(id), p, 0, `Photo, ${angle(yaw)}`);
    if (Math.abs(yaw) > 30) add(byId('nose'), p, 0, `Photo, ${angle(yaw)}`);
  }
  return jobs;
}

/** his resting face and ours in the same picture: px of the source */
type Pair = { source: string; k: number; w: number; h: number; fy: number; pose: Pose; z: number[]; his: Face; ours: Record<string, Face>; eyes: Record<string, Array<{ c: number[]; r: number }>> };

async function render(name: string, jobs: Job[], work: string, pairs?: Map<string, Pair>) {
  const head = await openHead(join(share, 'export/models', `${name}.glb`), {}, !clayOnly);
  try {
    const has = (k: string) => head.info.keys.includes(k);
    const eyes = await head.eyeballs();
    const poseAt = (c: Source, k: number, crop: Job['crop'], size: Job['size']) => {
      const s = c.solved(name);
      const z = size[0] / crop[2];
      return { ...s.poses[k]!, w: size[0], h: size[1], fullW: c.w * z, fullH: c.h * z, offX: crop[0] * z, offY: crop[1] * z, fy: s.fy * z };
    };
    const gazes = new Map<string, Gaze[]>();
    const gazeAt = (c: Source, k: number) => {
      const s = c.solved(name);
      if (!gazes.has(c.id)) gazes.set(c.id, gazeOf(c.lm, c.bs, s.poses, { fy: s.fy, w: c.w, h: c.h }, eyes));
      return gazes.get(c.id)![k]!;
    };
    const view = (j: Job, w: Weights) => {
      const gaze = gazeAt(j.source, j.k);
      // a held face has its eyes open, unless shutting them is the face: MediaPipe takes a squint for half a blink
      const lids = Object.fromEntries(['eyeBlinkLeft', 'eyeBlinkRight'].map((k) => [k, w[k] ?? 0]));
      return { ...poseAt(j.source, j.k, j.crop, j.size), morphs: finish({ ...w }, lids, gaze, has), gaze, wrinkles: true };
    };
    /** each clay picture as movement from this head at rest in the same clip */
    type Shown = { c: Source; k: number; crop: Job['crop']; size: Job['size']; view: object };
    const find = async (dir: string, list: Shown[]): Promise<Face[]> => {
      if (!list.length) return [];
      const { lm } = await shoot(head, join(work, dir), list.map((x) => ({ ...x.view, ...CLAY })));
      return list.map(({ crop, size }, i) => lm[i]?.map(([x, y]): Pt => [(x * crop[2]) / size[0] + crop[0], (y * crop[2]) / size[0] + crop[1]]) ?? null);
    };
    const read = async (dir: string, list: Shown[]) => {
      const faces = await find(dir, list);
      return list.map(({ c, k }, i) => {
        const s = c.solved(name);
        const f = faces[i] ?? null;
        return f && measure(liftAll(f, s.poses[k]!, { fy: s.fy, w: c.w, h: c.h }, depths(c.model(name))));
      });
    };
    const clips = [...new Set(jobs.map((j) => j.source))].filter((c) => c.mm.length > 1);
    const resting = (c: Source, k: number): Shown => {
      const at = cropOf(c.lm[k]!);
      const gaze = gazeAt(c, k);
      return { c, k, ...at, view: { ...poseAt(c, k, at.crop, at.size), morphs: eyeLookMorphs(gaze.yaw, gaze.pitch), gaze, wrinkles: true } };
    };
    const still = clips.flatMap((c) => c.rest.filter((k, i) => c.mm[k] && i % Math.max(1, Math.floor(c.rest.length / 9)) === 0).map((k) => resting(c, k)));
    if (pairs) {
      const shown = jobs.filter((j) => j.state.id === 'eyes' && !still.some((x) => x.c === j.source && x.k === j.k)).map((j) => resting(j.source, j.k));
      const more = [...new Set(jobs.map((j) => j.source))].filter((c) => c.mm.length === 1 && !shown.some((x) => x.c === c)).map((c) => resting(c, 0));
      const list = [...still, ...shown, ...more];
      (await find('pairs', list)).forEach((f, i) => {
        const { c, k } = list[i]!;
        const s = c.solved(name);
        const p = pairs.get(`${c.id} ${k}`) ?? { source: c.id, k, w: c.w, h: c.h, fy: s.fy, pose: s.poses[k]!, z: depths(c.model(name)), his: c.lm[k]!, ours: {}, eyes: {} };
        p.ours[name] = f;
        p.eyes[name] = eyes;
        pairs.set(`${c.id} ${k}`, p);
      });
      return;
    }
    const seen = await read('rest', still);
    const rest = new Map(clips.map((c) => [c.id, medianFace(present(seen.filter((_, i) => still[i]!.c === c).map((m) => m ?? null)))]));
    for (const [id, m] of rest) if (!Number.isFinite(m.width)) throw new Error(`${name}: no face found at rest in ${id}`);
    const tries = async (dir: string, list: Array<{ j: Job; w: Weights }>) =>
      (await read(dir, list.map(({ j, w }) => ({ c: j.source, k: j.k, crop: j.crop, size: j.size, view: view(j, w) })))).map((m, i) => {
        const r = rest.get(list[i]!.j.source.id);
        return m && r ? movement([m], r)[0]! : null;
      });
    // the strength, then the jaw, at which our landmarks come closest to his
    const fit = jobs.filter((j) => j.his && j.state.moves.length);
    const strong = await tries('strength', fit.flatMap((j) => STEPS.map((x) => ({ j, w: mix(j.state, has, x) }))));
    const strength = new Map(fit.map((j, i) => [j, STEPS[closest(j.state, j.his!, strong.slice(i * STEPS.length, (i + 1) * STEPS.length))]!]));
    const parted = fit.filter((j) => j.state.jaw);
    const open = await tries('jaw', parted.flatMap((j) => JAWS.map((x) => ({ j, w: mix(j.state, has, strength.get(j)!, x) }))));
    const jaw = new Map(parted.map((j, i) => [j, JAWS[closest(j.state, j.his!, open.slice(i * JAWS.length, (i + 1) * JAWS.length))]!]));
    const usual = (s: State, of: Map<Job, number>, d: number) => [...of].find(([j]) => j.state === s)?.[1] ?? d;
    const last = jobs.map((j) => ({ j, w: mix(j.state, has, strength.get(j) ?? usual(j.state, strength, j.state.at ?? 1), jaw.get(j) ?? (j.state.jaw ? usual(j.state, jaw, 0) : 0)) }));
    const got = await tries('chosen', last);
    jobs.forEach((j, i) => {
      j.ours.push(got[i] ?? ({} as Measures));
      j.heads.push({ head: name, clay: `${j.name}-${name}-clay.webp`, ...(clayOnly ? {} : { skin: `${j.name}-${name}-skin.webp` }), strength: strength.get(j) ?? null, jaw: jaw.get(j) ?? 0 });
    });
    for (const on of clayOnly ? (['clay'] as const) : (['clay', 'skin'] as const)) {
      const dir = join(work, on);
      await draw(head, dir, last.map(({ j, w }) => ({ ...view(j, w), transparent: true, ...(on === 'clay' ? CLAY : {}) })), on);
      face('pack', dir);
      jobs.forEach((j, i) => copyFileSync(join(dir, `${String(i).padStart(5, '0')}.webp`), join(pictures, `${j.name}-${name}-${on}.webp`)));
      rmSync(dir, { recursive: true, force: true });
    }
  } finally {
    await head.close();
  }
}

function shotOf(j: Job): Shot {
  const f = j.source.lm[j.k]!;
  const at = (i: number): [number, number] => [Math.round(((f[i]![0] - j.crop[0]) * j.size[0]) / j.crop[2]), Math.round(((f[i]![1] - j.crop[1]) * j.size[0]) / j.crop[2])];
  const video = j.source.mm.length > 1;
  const t = j.k / FPS;
  const word = video && j.source.words.find(([, a, b]) => t >= a && t < b)?.[0];
  return {
    source: j.source.id, title: j.title, ...(video ? { clip: j.source.id, t: +t.toFixed(3) } : {}), ...(word ? { word } : {}), size: j.size,
    mouth: [...at(61), ...at(291)], eyes: [...at(33), ...at(263)], his: `${j.name}-his.jpg`, heads: j.heads, mm: j.his && j.ours.every((o) => 'width' in o) ? rows(j.his, j.ours) : [],
  };
}

async function main(work: string) {
  const capture = existsSync(takeFile) ? json<Capture>(takeFile) : null;
  const all = [
    ...(capture ? [clip('capture', 'Phone capture', resolve(dirname(takeFile), capture.video), capture)] : []),
    clip('expressions', 'Expressions video', join(share, 'videos/owyn-facial-expressions.mp4')), clip('reading', 'Reading video', join(share, 'videos/owyn-lip-sync-reading.mp4')),
  ];
  const jobs = pick(all, photos(work, all.at(-1)!), capture);
  if (measuring) {
    const pairs = new Map<string, Pair>();
    for (const n of names) await render(n, jobs, work, pairs);
    console.log(`${save(`${KEEP}/eyes.json`, [...pairs.values()])}: ${pairs.size} moments and photos`);
    return;
  }
  mkdirSync(pictures, { recursive: true, mode: 0o700 });
  face('grab', save(join(work, 'grab.json'), jobs.map((j) => ({ src: j.source.video, frame: j.source.src[j.k], crop: j.crop, size: j.size, out: join(pictures, `${j.name}-his.jpg`) }))));
  console.log(`${jobs.length} pictures of him`);
  for (const n of names) {
    await render(n, jobs, work);
    console.log(`${n} drawn`);
  }
  const file = join(pictures, 'states.js');
  const old = only.length && existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8').slice('STATES = '.length, -2)) as StatesData).states : [];
  const states = STATES.map((s): StateData => {
    const shots = jobs.filter((j) => j.state === s).map(shotOf);
    return shots.length || !old.length ? { id: s.id, label: s.label, group: s.group, zoom: s.zoom, shots } : old.find((o) => o.id === s.id)!;
  });
  writeFileSync(file, `STATES = ${JSON.stringify({ heads: names, dir: 'states/', states } satisfies StatesData)};\n`);
  const kept = new Set(states.flatMap((s) => s.shots.flatMap((x) => [x.his, ...x.heads.flatMap((h) => [h.clay, h.skin])])));
  for (const f of readdirSync(pictures)) if (/\.(jpg|webp)$/.test(f) && !kept.has(f)) rmSync(join(pictures, f));
  await writePlayer(out, { states: true, ...(opt('clips') ? { clips: relative(out, resolve(opt('clips'))) } : {}) });
  for (const j of jobs) {
    if (!j.his || !j.state.moves.length) continue;
    console.log(`${j.state.id} (${j.source.id} ${(j.k / FPS).toFixed(2)} s): ${j.heads.map((h, i) => `${basename(h.head)} at ${h.strength}${h.jaw ? `, jaw ${h.jaw}` : ''}, off ${'width' in j.ours[i]! ? apart(j.state, j.his!, j.ours[i]!).toFixed(1) : '?'} mm`).join(' · ')}`);
    for (const r of rows(j.his, j.ours, j.state.moves)) console.log(`    ${r[0]}: his ${r[1]}, ours ${r.slice(2).join(' / ')}`);
  }
  console.log(`✓ ${join(out, 'index.html')}`);
}

const work = mkdtempSync(join(tmpdir(), 'owyn-states-'));
try {
  await main(work);
} finally {
  rmSync(work, { recursive: true, force: true });
}

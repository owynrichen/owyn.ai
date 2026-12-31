// "Take me to the hangar", "put on the suit", "have a drink": whole utterances that change the room, what he wears or
// drunk mode. The names come
// from the catalogues (config/rooms.json, config/wardrobe.json), so a new room or outfit is heard without a change
// here; verbs, synonyms and lines are in config/commands.json.
import registry from '../config/commands.json' with { type: 'json' };
import rooms from '../config/rooms.json' with { type: 'json' };
import wardrobe from '../config/wardrobe.json' with { type: 'json' };
import { commandNorm, saidForms } from './command-registry.ts';
import { BEARD_STEPS, clampLevel, HAIR_STEPS, maxLevel, type Steps } from './looks.ts';
import type { SceneChange } from './protocol.ts';
import { STYLE_IDS, STYLE_LINES, STYLE_NEXT_PHRASES, STYLE_OFF_PHRASES, STYLES } from './styles.ts';

type Slot = keyof NonNullable<SceneChange['wear']>;
type Entry = { name?: string; names?: string[]; bare?: string[]; line?: string };

const cfg = registry.scenes;
const lines = registry.lines;
const roomCfg = cfg.rooms as Record<string, Entry>;
const wearCfg = cfg.wear as Record<string, Entry>;
const SLOTS: readonly Slot[] = ['outfit', 'hat', 'glasses', 'wig'];
const NONE: Record<Slot, string> = { outfit: 'tshirt', hat: 'none', glasses: 'none', wig: 'none' };

/** the start of a catalogue label: "Music studio (modelled): ..." is "music studio" */
const head = (label: string) => label.split(/[(:,]| with /)[0]!.trim();
const words = (id: string) => id.replace(/[-_]/g, ' ');

/** how each room may be called -> its id */
const ROOM_NAMES = new Map<string, string>();
for (const [id, r] of Object.entries(rooms as Record<string, { label: string }>))
  for (const n of [words(id), head(r.label), ...(roomCfg[id]?.names ?? [])]) ROOM_NAMES.set(commandNorm(n), id);
const BARE = new Map<string, string>();
for (const [id, r] of Object.entries(roomCfg)) if (Object.hasOwn(rooms, id)) for (const n of r.bare ?? []) BARE.set(commandNorm(n), id);

/** how each thing to wear may be called -> [slot, id]. The config's synonyms win over catalogue names */
const WEAR_NAMES = new Map<string, [Slot, string]>();
for (const slot of SLOTS)
  for (const [id, item] of Object.entries(wardrobe[slot] as Record<string, { label: string }>)) {
    if (id === 'none') continue;
    for (const n of slot === 'wig' ? [`${words(id)} wig`] : [words(id), head(item.label)]) WEAR_NAMES.set(commandNorm(n), [slot, id]);
  }
for (const [key, e] of Object.entries(wearCfg)) {
  const [slot, id] = key.split(':') as [Slot, string];
  if (Object.hasOwn(wardrobe[slot], id)) for (const n of e.names ?? []) WEAR_NAMES.set(commandNorm(n), [slot, id]);
}

type Fun = { id: string; phrases: string[]; line: string; change: Omit<SceneChange, 'hair' | 'beard'> & { hair?: number; beard?: number | 'min' } };
const FUN = new Map<string, Fun>();
for (const f of cfg.fun as Fun[]) for (const p of f.phrases) FUN.set(commandNorm(p), f);

const STYLE_NAMES = new Map<string, string>();
for (const id of STYLE_IDS) for (const p of STYLES[id]!.phrases) STYLE_NAMES.set(commandNorm(p), id);

const styleCommand = (id: string): SceneCommand => ({ id: 'style', change: { style: id }, say: STYLES[id]?.line ?? STYLE_LINES.off });

/** what the page last reported, or what was last asked of it */
export type SceneState = { outfit?: string; scene?: string; hair?: number; beard?: number; style?: string; /** the page's `styles` switch */ styles?: boolean };

export type SceneCommand = {
  id: string;
  /** absent: nothing to change, only the line */
  change?: SceneChange;
  say: string;
};

const fill = (line: string, name: string) => line.replace('{name}', name);
const roomCommand = (id: string): SceneCommand => {
  const e = roomCfg[id];
  return { id: 'room', change: { room: id }, say: e?.line ?? fill(lines.room, e?.name ?? head((rooms as Record<string, { label: string }>)[id]!.label).toLowerCase()) };
};
const wearCommand = (slot: Slot, id: string, spoken: string): SceneCommand => ({
  id: 'wear',
  change: { wear: { [slot]: id } },
  say: fill(lines.wear, wearCfg[`${slot}:${id}`]?.name ?? `the ${spoken}`),
});

/** what follows one of `verbs` at the start of the utterance, longest verb first */
function after(said: string, verbs: string[]): string[] {
  return verbs
    .map(commandNorm)
    .filter((v) => said.startsWith(`${v} `))
    .map((v) => said.slice(v.length + 1));
}

const STEPS = { hair: HAIR_STEPS, beard: BEARD_STEPS } as const;

/** a fun command: hair and beard steps (1 / -1 from here, 0 the usual, 'min' all off) become the level asked for */
function funCommand(f: Fun, now: SceneState): SceneCommand {
  const say = lines[f.line as keyof typeof lines];
  for (const part of ['hair', 'beard'] as const) {
    const step = f.change[part];
    if (step === undefined) continue;
    const s: Steps = STEPS[part];
    const at = clampLevel(s, now[part] ?? 0);
    const to = step === 'min' ? s.min : step === 0 ? 0 : clampLevel(s, at + step);
    if (step !== 0 && to === at) return { id: f.id, say: lines[`${part}${to === maxLevel(s) && step === 1 ? 'Max' : 'Min'}`] };
    return { id: f.id, change: { [part]: to }, say };
  }
  if (f.change.reset) return { id: f.id, change: { reset: true }, say };
  return { id: f.id, change: f.change as SceneChange, say };
}

/** the next of `ids` after `at` (the first, when `at` is none of them) */
const nextOf = (ids: string[], at: string | undefined) => ids[(ids.indexOf(at ?? '') + 1) % ids.length]!;

/** `outfit`: what he wears now (as the client reported it), for "take off the tie" */
function takeOff(what: string, outfit: string | undefined): SceneCommand | null {
  if (what === 'tie') return outfit === 'suit' ? { id: 'wear', change: { wear: { outfit: 'suit-open' } }, say: lines.takeOff } : { id: 'wear', say: lines.noTie };
  const slot = (cfg.off as Record<string, Slot>)[what] ?? WEAR_NAMES.get(what)?.[0];
  return slot ? { id: 'wear', change: { wear: { [slot]: NONE[slot] } }, say: lines.takeOff } : null;
}

/** The change a whole utterance asks for, or null: one that only mentions a room or a garment is an ordinary turn. */
export function matchScene(text: string, now: SceneState = {}, random: () => number = Math.random): SceneCommand | null {
  const is = (list: string[], said: string) => list.some((p) => commandNorm(p) === said);
  const { outfit } = now;
  for (const said of saidForms(text)) {
    const fun = FUN.get(said);
    if (fun) return funCommand(fun, now);
    if (now.styles) {
      const style = STYLE_NAMES.get(said);
      if (style) return styleCommand(style);
      if (is(STYLE_OFF_PHRASES, said)) return styleCommand('off');
      if (is(STYLE_NEXT_PHRASES, said)) return styleCommand(nextOf(STYLE_IDS, now.style));
    }
    const outfits = Object.keys(wardrobe.outfit);
    const surprise = is(cfg.surprise, said);
    if (surprise || is(cfg.nextOutfit, said)) {
      const at = outfit ?? 'tshirt';
      const rest = outfits.filter((o) => o !== at);
      const id = surprise ? rest[Math.min(rest.length - 1, Math.floor(random() * rest.length))]! : nextOf(outfits, at);
      const name = wearCfg[`outfit:${id}`]?.name ?? `the ${words(id)}`;
      return { id: 'next_outfit', change: { wear: { outfit: id } }, say: fill(lines.nextOutfit, name) };
    }
    if (is(cfg.nextRoom, said)) return roomCommand(nextOf(Object.keys(rooms), now.scene));
    if (cfg.default.some((p) => commandNorm(p) === said)) return { id: 'room', change: { room: 'default' }, say: lines.roomDefault };
    if (cfg.plain.some((p) => commandNorm(p) === said)) return { id: 'room', change: { room: 'plain' }, say: lines.roomPlain };
    if (cfg.drink.some((p) => commandNorm(p) === said)) return { id: 'drink', change: { drunk: true }, say: lines.drunk };
    if (cfg.sober.some((p) => commandNorm(p) === said)) return { id: 'drink', change: { drunk: false }, say: lines.sober };
    const bare = BARE.get(said);
    if (bare) return roomCommand(bare);
    // "go under the bridge": the verb "go" leaves "under bridge", a name of its own
    for (const rest of after(said, cfg.roomVerbs)) {
      const room = ROOM_NAMES.get(rest);
      if (room) return roomCommand(room);
    }
    // "take off" before "take me": both start a command, only one is about clothes
    for (const rest of after(said, cfg.offVerbs)) {
      const c = takeOff(rest, outfit);
      if (c) return c;
    }
    const around = /^(take|put) (.+) (off|on)$/.exec(said);
    if (around?.[1] === 'take' && around[3] === 'off') {
      const c = takeOff(around[2]!, outfit);
      if (c) return c;
    }
    // "sunglasses on", "hat off", "no wig": nothing but the thing and which way
    const toggle = /^(?:(.+) (on|off)|no (.+))$/.exec(said);
    if (toggle) {
      const what = toggle[1] ?? toggle[3]!;
      const item = WEAR_NAMES.get(what);
      if (toggle[2] === 'on' && item) return wearCommand(item[0], item[1], what);
      if (toggle[2] !== 'on' && (item?.[0] !== 'outfit' || toggle[2])) {
        const c = takeOff(what, outfit);
        if (c) return c;
      }
    }
    for (const rest of [...after(said, cfg.wearVerbs), ...(around?.[1] === 'put' && around[3] === 'on' ? [around[2]!] : [])]) {
      const item = WEAR_NAMES.get(rest);
      if (item) return wearCommand(item[0], item[1], rest);
    }
  }
  return null;
}

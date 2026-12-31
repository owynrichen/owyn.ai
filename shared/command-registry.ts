// The voice commands he responds to (config/commands.json): which are available on a device and deployment, and which
// whole utterance asks for one. The server matches (never the LLM); the About panel lists the same file.
import registry from '../config/commands.json' with { type: 'json' };
import { normalizePhrase } from './commands.ts';
import { STYLE_IDS, STYLE_OFF_PHRASES, STYLES } from './styles.ts';

export type CommandContext = {
  /** the device has a camera API */
  camera: boolean;
  /** "what do you see?" works: the server has vision on and this client can send a picture */
  vision: boolean;
  kiosk: boolean;
  /** this client can calibrate eye contact by voice: it has a camera and, on a kiosk, was set to allow it */
  eyeContact: boolean;
  /** this client can change rooms and outfits when asked (on a kiosk, only if enabled) */
  scenes: boolean;
  /** this client can copy the visitor's face when asked (it has a camera and, on a kiosk, was set to) */
  mirror?: boolean;
  /** a problem can be reported by telling him (reports are on for everyone, not a kiosk) */
  reports?: boolean;
  /** the style shaders are switched on for this page (the `styles` setting) */
  styles?: boolean;
  /** this client can keep the visitor's name in its own storage (not a kiosk) */
  remember?: boolean;
};

export type Command = { id: string; group: string; phrases: string[]; description: string; requires: string[]; example?: string; /** said in the spoken help */ spoken?: string };

/** the style entry's phrases and description come from the style registry, so a new style is listed by itself */
const styled = (c: Command): Command =>
  c.id !== 'style' ? c : { ...c, phrases: [...STYLE_IDS.slice(0, 2).map((id) => STYLES[id]!.phrases[0]!), STYLE_OFF_PHRASES[0]!], description: `over the whole picture: ${STYLE_IDS.map((id) => `${STYLES[id]!.label} ("${STYLES[id]!.phrases[0]}")`).join(', ')}; "${STYLE_OFF_PHRASES[0]}" for plain again` };

export const COMMANDS: Command[] = registry.commands.map(styled);
export const COMMAND_LINES = registry.lines;

export function availableCommands(ctx: CommandContext): Command[] {
  const has: Record<string, boolean> = { camera: ctx.camera, vision: ctx.vision, eyeContact: ctx.camera && ctx.eyeContact, scenes: ctx.scenes, mirror: ctx.camera && !!ctx.mirror, reports: !!ctx.reports, remember: !!ctx.remember && !ctx.kiosk, styles: !!ctx.styles, kiosk: ctx.kiosk, notKiosk: !ctx.kiosk };
  return COMMANDS.filter((c) => c.requires.every((r) => has[r] === true));
}

/** what to show or tell for a command: its first two phrases, quoted */
export const examples = (c: Command) => (c.phrases.length ? c.phrases.slice(0, 2).map((p) => `"${p}"`).join(' or ') : (c.example ?? ''));

const help = registry.help;
export const HELP_HEADING = help.heading;

export type HelpGroup = { id: string; title: string; lead: string; commands: Command[] };

/** the on-screen and spoken help: the commands given, by group, empty groups left out */
export function helpGroups(commands: Command[]): HelpGroup[] {
  return help.groups.map((g) => ({ ...g, commands: commands.filter((c) => c.group === g.id) })).filter((g) => g.commands.length);
}

/** what he says for "help": one example a group, fixed text, only of what works here */
export function spokenHelp(ctx: CommandContext): string {
  const commands = availableCommands(ctx);
  const tries = helpGroups(commands).flatMap((g) => {
    const c = g.commands.find((x) => x.spoken);
    return c ? [`${g.lead}, say "${c.spoken}".`] : [];
  });
  return [help.intro, ...tries, ...(commands.some((c) => c.id === 'reset') ? [help.undo] : []), help.outro].join(' ');
}

export type Intent = 'eye_contact' | 'camera_on' | 'camera_off' | 'mirror_on' | 'mirror_off' | 'help';
const INTENTS: readonly string[] = ['eye_contact', 'camera_on', 'camera_off', 'mirror_on', 'mirror_off', 'help'] satisfies Intent[];

const LEAD = /^(?:(?:so|well|and|hi|hello|alright|right|then|can you|could you|can we|could we|will you|would you|go ahead and|just) )+/;
const TAIL = /(?: (?:here|there|then|today|for me|again|thanks|thank you|buddy|man))+$/;
// light fuzziness: articles don't matter, and only "camera" has known spellings (a general edit distance would turn
// "stop cooking" into "stop looking")
export const commandNorm = (t: string) =>
  normalizePhrase(t.replace(/(\w)['’](\w)/g, '$1$2'))
    .split(' ')
    .filter((w) => !['the', 'your', 'my', 'a', 'an'].includes(w))
    .join(' ')
    .replace(/\b(?:web cam|webcam|camara|camra|cam)\b/g, 'camera');

/** A whole utterance as it may be compared: as said, and without a leading "can you" or a trailing "please". */
export function saidForms(text: string): string[] {
  const t = commandNorm(text);
  return t ? [...new Set([t, t.replace(LEAD, ''), t.replace(TAIL, ''), t.replace(LEAD, '').replace(TAIL, '')])] : [];
}

/** The command a whole utterance asks for, or null: one that only mentions the camera is an ordinary turn. */
export function matchIntent(text: string, ctx: CommandContext): Intent | null {
  const said = new Set(saidForms(text));
  if (!said.size) return null;
  const hit = availableCommands(ctx).find((c) => INTENTS.includes(c.id) && c.phrases.some((p) => said.has(commandNorm(p))));
  // the ways of asking what there is to ask are too many to list
  if (!hit && help.patterns.some((p) => [...said].some((t) => new RegExp(`^(?:${p})$`).test(t)))) return 'help';
  return (hit?.id as Intent | undefined) ?? null;
}

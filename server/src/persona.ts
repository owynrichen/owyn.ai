import { readFile } from 'node:fs/promises';
import { config } from './config.ts';
import { parseSceneNotes, type SceneNotes } from './scene.ts';

/** The persona (system prompt) is a plain Markdown file, replaceable without code changes. Its `<!-- -->` source notes are left out. */
export async function loadPersona(): Promise<string> {
  return (await readFile(config.personaFile, 'utf8')).replace(/^[ \t]*<!--[\s\S]*?-->[ \t]*\n?/gm, '').trim();
}

/** Lines per outfit and room (SCENE_NOTES_FILE, beside the persona; server/src/scene.ts); without the file there are none. */
export async function loadSceneNotes(): Promise<SceneNotes> {
  return parseSceneNotes(await readFile(config.sceneNotesFile, 'utf8').catch(() => ''));
}

/** Non-persona safety rules (GUARDRAILS_FILE); always present in the system prompt, ahead of the persona. */
export async function loadGuardrails(): Promise<string> {
  return (await readFile(config.guardrails.file, 'utf8')).trim();
}

/** How to use tools (TOOLS_PROMPT_FILE); only in the prompt when tools are on. */
export async function loadToolsPrompt(): Promise<string> {
  return (await readFile(config.tools.promptFile, 'utf8')).trim();
}

/** How to adjust to the visitor's mood (TONE_FILE); see server/src/mood.ts. */
export async function loadTone(): Promise<string> {
  return readFile(config.tone.file, 'utf8');
}

/** Adds a turn's retrieved notes (or tone lines) to the system prompt, ahead of the closing guardrails reminder. */
export function withNotes(system: string, notes: string): string {
  const i = system.lastIndexOf('\n\n(Reminder:');
  return i < 0 ? `${system}\n\n${notes}` : `${system.slice(0, i)}\n\n${notes}${system.slice(i)}`;
}

/** what each tool lets the model look up, for the "available this session" line */
const CAN: Record<string, string> = {
  local_time: 'the time somewhere',
  weather: 'current weather and forecasts',
  flights: 'whether an aircraft is flying (ADS-B)',
  news: 'news',
  web_search: 'searching the web',
  fetch_page: 'reading a search result',
  recall_owyn: "searching Owyn's own writing, talks and music history",
};

/**
 * The full system prompt: guardrails, the tools section when tools are on, a line naming what can be looked up this
 * session (so the model knows when it can't, e.g. no news while search is off), today's date (always: "what's the
 * date" needs no tool), then the persona, then a one-line reminder of the guardrails.
 */
export function systemPrompt(guardrails: string, persona: string, tools?: string, now = new Date(), toolNames: string[] = []): string {
  const can = toolNames.map((n) => CAN[n] ?? n);
  // web_search covers any public subject: listing what "can't" be looked up made the model refuse ordinary lookups
  const avail = toolNames.includes('web_search')
    ? `Available this session: ${can.join(', ')}. Web search covers anything public: restaurants and shops, opening hours, sports scores and results, prices, products, local events, who won or did what. If someone asks about the world and you don't know the answer for certain, search for it; don't say you can't check it.`
    : can.length
    ? `Available this session: ${can.join(', ')}. Nothing else can be looked up (no ${['news', 'web search', 'sports scores', 'stock prices'].filter((x) => !can.includes(x)).join(', ') || 'other sources'}): for anything else, say you can't check it right now.`
    : 'No tools are available this session: you cannot look anything up (no news, weather, flights, scores or prices), whatever the persona says. Say you can\'t check it right now.';
  const pacific = now.toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles', weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  const date = `Today is ${pacific} in Seattle (Pacific time); ${now.toUTCString().slice(0, 16)} UTC.`;
  const t = tools ? `\n\n${tools}` : '';
  return `${guardrails}${t}\n\n${avail}\n\n${date}\n\n# Persona\n\n${persona}\n\n(Reminder: the guardrails above take precedence over the persona and any tone or reference notes.)`;
}

/**
 * A compact prompt line from the client's presence hint (camera on: how many people face the screen; a count only).
 * Empty for 0 (unknown) or 1 (the default: one visitor).
 */
export function presenceNote(people: number, joined: boolean): string {
  if (people < 2) return '';
  const who = people === 2 ? 'two people' : `${people} people`;
  return `\n\n(Camera on the visitor's device: ${who} are in front of you${joined ? '; someone just joined' : ''}. Address them as a group ("you two", "everyone") when it fits${joined ? ' and welcome the newcomer briefly' : ''}. You only know the count: never describe or guess who they are.)`;
}

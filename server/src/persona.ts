import { readFile } from 'node:fs/promises';
import { config } from './config.ts';

/** The persona (system prompt) is a plain Markdown file, replaceable without code changes. */
export async function loadPersona(): Promise<string> {
  return (await readFile(config.personaFile, 'utf8')).trim();
}

/** Non-persona safety rules (GUARDRAILS_FILE); always present in the system prompt, ahead of the persona. */
export async function loadGuardrails(): Promise<string> {
  return (await readFile(config.guardrails.file, 'utf8')).trim();
}

/** How to use tools (TOOLS_PROMPT_FILE); only in the prompt when tools are on. */
export async function loadToolsPrompt(): Promise<string> {
  return (await readFile(config.tools.promptFile, 'utf8')).trim();
}

/** what each tool lets the model look up, for the "available this session" line */
const CAN: Record<string, string> = {
  local_time: 'the time somewhere',
  weather: 'current weather and forecasts',
  flights: 'whether an aircraft is flying (ADS-B)',
  news: 'news',
  web_search: 'web search',
  fetch_page: 'reading a search result',
};

/**
 * The full system prompt: guardrails, the tools section when tools are on, a line naming what can be looked up this
 * session (so the model knows when it can't, e.g. no news while search is off), today's date (always: "what's the
 * date" needs no tool), then the persona, then a one-line reminder of the guardrails.
 */
export function systemPrompt(guardrails: string, persona: string, tools?: string, now = new Date(), toolNames: string[] = []): string {
  const can = toolNames.map((n) => CAN[n] ?? n);
  const avail = can.length
    ? `Available this session: ${can.join(', ')}. Nothing else can be looked up (no ${['news', 'web search', 'sports scores', 'stock prices'].filter((x) => !can.includes(x)).join(', ') || 'other sources'}): for anything else, say you can't check it right now.`
    : 'No tools are available this session: you cannot look anything up (no news, weather, flights, scores or prices), whatever the persona says. Say you can\'t check it right now.';
  const pacific = now.toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles', weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  const date = `Today is ${pacific} in Portland (Pacific time); ${now.toUTCString().slice(0, 16)} UTC.`;
  const t = tools ? `\n\n${tools}` : '';
  return `${guardrails}${t}\n\n${avail}\n\n${date}\n\n# Persona\n\n${persona}\n\n(Reminder: the guardrails above take precedence over the persona.)`;
}

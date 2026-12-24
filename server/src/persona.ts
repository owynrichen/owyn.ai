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

/**
 * The full system prompt: guardrails, the tools section (with today's date, so freshness can be judged) when tools are
 * on, then the persona, then a one-line reminder of the guardrails.
 */
export function systemPrompt(guardrails: string, persona: string, tools?: string, now = new Date()): string {
  const t = tools ? `\n\n${tools}\n\nToday is ${now.toUTCString().slice(0, 16)} (UTC).` : '';
  return `${guardrails}${t}\n\n# Persona\n\n${persona}\n\n(Reminder: the guardrails above take precedence over the persona.)`;
}

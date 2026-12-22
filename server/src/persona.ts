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

/** The full system prompt: guardrails, then the persona, then a one-line reminder of the guardrails. */
export function systemPrompt(guardrails: string, persona: string): string {
  return `${guardrails}\n\n# Persona\n\n${persona}\n\n(Reminder: the guardrails above take precedence over the persona.)`;
}

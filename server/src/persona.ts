import { readFile } from 'node:fs/promises';
import { config } from './config.ts';

/** The persona (system prompt) is a plain Markdown file, replaceable without code changes. */
export async function loadPersona(): Promise<string> {
  return (await readFile(config.personaFile, 'utf8')).trim();
}

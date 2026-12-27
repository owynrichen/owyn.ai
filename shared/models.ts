// Head model names (GET /api/models, the ?head= setting): plain file names under /models/ without ".glb".
export const MODEL_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
export const DEFAULT_MODEL = 'head';

export type ModelInfo = { name: string; bytes: number };

/** The model name for a param ("head-owyn-a9" or "head-owyn-a9.glb"), or null if it isn't a plain, safe name. */
export function modelName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const name = raw.replace(/\.glb$/i, '');
  return MODEL_NAME.test(name) ? name : null;
}

/** body*.glb are not heads: they hang under one (src/body.ts). */
export const isHeadModel = (name: string) => !/^body\b/.test(name);

/** Sorts model names with the published head first, then alphabetically (natural order). */
export function sortModels<T extends { name: string }>(list: T[]): T[] {
  return list.sort((a, b) => (a.name === DEFAULT_MODEL ? -1 : b.name === DEFAULT_MODEL ? 1 : a.name.localeCompare(b.name, 'en', { numeric: true })));
}

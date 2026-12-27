// GET /api/models: the head models (*.glb) the server can serve, for the client's Head model selector and the ?head=
// allow-list. Lists only plain names (shared/models.ts MODEL_NAME) found directly in the given directories; no
// recursion, no symlink-following outside them, nothing but name and size.
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { modelName, sortModels, type ModelInfo } from '../../shared/models.ts';

export async function listModels(dirs: readonly string[]): Promise<ModelInfo[]> {
  const seen = new Map<string, ModelInfo>();
  for (const dir of dirs) {
    const entries = await readdir(dir).catch(() => [] as string[]);
    for (const file of entries) {
      if (!/\.glb$/i.test(file)) continue;
      const name = modelName(file);
      if (!name || name + '.glb' !== file || seen.has(name) || /^body\b/.test(name)) continue; // body*.glb hang under a head (src/body.ts)
      const s = await lstat(join(dir, file)).catch(() => null);
      if (s?.isFile()) seen.set(name, { name, bytes: s.size });
    }
  }
  return sortModels([...seen.values()]);
}

// An in-memory overlay over node:fs for testing the tools' scripts: writes never reach the disk, and reads come from
// `files` first (null = the file is missing), then from the real repository.
import type * as fs from 'node:fs';

type State = { files: Map<string, Buffer | null>; removed: string[]; dirs: Map<string, string[]> };
const g = globalThis as { __vfs?: State };
export const vfs: State = (g.__vfs ??= { files: new Map(), removed: [], dirs: new Map() });

export const reset = () => {
  vfs.files.clear();
  vfs.removed.length = 0;
  vfs.dirs.clear();
};
export const put = (path: string, data: string | Buffer | object | null) =>
  vfs.files.set(path, data === null || Buffer.isBuffer(data) ? data : Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)));
export const text = (path: string) => vfs.files.get(path)?.toString('utf8');
export const json = <T = any>(path: string) => JSON.parse(text(path)!) as T;

export function fsMock(real: typeof fs) {
  const get = (p: unknown) => vfs.files.get(String(p));
  const missing = (p: unknown) => Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
  const mocked = {
    ...real,
    existsSync: (p: fs.PathLike) => (vfs.files.has(String(p)) ? get(p) !== null : real.existsSync(p)),
    readFileSync: (p: fs.PathLike, enc?: BufferEncoding) => {
      if (!vfs.files.has(String(p))) return real.readFileSync(p, enc!);
      const data = get(p);
      if (!data) throw missing(p);
      return enc ? data.toString(enc) : data;
    },
    writeFileSync: (p: fs.PathLike, data: string | Uint8Array) => void put(String(p), Buffer.from(data)),
    copyFileSync: (from: fs.PathLike, to: fs.PathLike) => void vfs.files.set(String(to), get(from) ?? Buffer.from(`copy of ${from}`)),
    renameSync: (from: fs.PathLike, to: fs.PathLike) => void vfs.files.set(String(to), get(from) ?? Buffer.from(`moved ${from}`)),
    readdirSync: (p: fs.PathLike) => vfs.dirs.get(String(p)) ?? real.readdirSync(p),
    mkdirSync: () => undefined,
    mkdtempSync: (prefix: string) => `${prefix}test`,
    rmSync: (p: fs.PathLike) => {
      vfs.removed.push(String(p));
      vfs.files.delete(String(p));
    },
  };
  return { ...mocked, default: mocked };
}

// What the browser tests share: a Vite dev server on a port of its own, and a headless Chrome that depends on nothing
// of the machine's (software GL, no audio device).
import { createServer as createNetServer, type AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { findChrome } from '../tools/lipsync/audio.ts';

// --disable-audio-output: Chrome plays into a fake device, so a machine with no output (or a busy one) can't fail
// the AudioContext
const ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--disable-audio-output'];

export const launch = (...args: string[]): Promise<Browser> => chromium.launch({ executablePath: findChrome(), args: [...ARGS, ...args] });

const freePort = () =>
  new Promise<number>((done) => {
    const s = createNetServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => done(port));
    });
  });

/** The client's dev server; /api and /ws go to `apiPort`. */
export async function serve(apiPort?: number): Promise<{ vite: ViteDevServer; base: string }> {
  if (apiPort !== undefined) process.env.API_PORT = String(apiPort); // read by vite.config.ts
  const vite = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { port: await freePort(), host: '127.0.0.1' } });
  await vite.listen();
  return { vite, base: vite.resolvedUrls!.local[0]! };
}

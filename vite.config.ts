import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

// API_PORT lets parallel checkouts run their own session server
const api = `127.0.0.1:${process.env.API_PORT ?? '3000'}`;

// The camera's face detector (src/camera) is self-hosted: MediaPipe's WASM is copied from node_modules to
// /camera/wasm/ (served in dev, emitted on build), so nothing loads from a CDN. Only the SIMD build is shipped.
const WASM = ['vision_wasm_internal.js', 'vision_wasm_internal.wasm'];
const wasmDir = join(dirname(createRequire(import.meta.url).resolve('@mediapipe/tasks-vision')), 'wasm');
const mediapipeWasm = (): Plugin => ({
  name: 'owyn-mediapipe-wasm',
  configureServer(server) {
    server.middlewares.use('/camera/wasm/', (req, res, next) => {
      const name = (req.url ?? '').split('?')[0]!.replace(/^\//, '');
      if (!WASM.includes(name)) return next();
      res.setHeader('content-type', name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
      res.end(readFileSync(join(wasmDir, name)));
    });
  },
  generateBundle() {
    for (const name of WASM) this.emitFile({ type: 'asset', fileName: `camera/wasm/${name}`, source: readFileSync(join(wasmDir, name)) });
  },
});

export default defineConfig({
  root: '.',
  plugins: [mediapipeWasm()],
  server: {
    proxy: {
      '/api': `http://${api}`,
      '/ws': { target: `ws://${api}`, ws: true },
    },
  },
  worker: { format: 'es' },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // the mic AudioWorklet must be a real file (a data: URL would need a looser CSP)
    assetsInlineLimit: (file) => (file.includes('worklet') ? false : undefined),
  },
});

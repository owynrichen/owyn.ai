import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { hashAssets, precompress } from './server/src/asset-build.ts';
import { ASSET_MANIFEST_FILE, type AssetManifest } from './shared/assets.ts';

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

// Asset caching (docs/architecture/client.md): content hashes baked into the client (src/assets.ts) and written beside it
// for the server, then brotli copies of what shrinks.
const versionedAssets = (): Plugin => {
  let manifest: AssetManifest = {};
  let outDir = 'dist';
  return {
    name: 'owyn-versioned-assets',
    apply: 'build',
    config() {
      manifest = hashAssets('public', Object.fromEntries(WASM.map((n) => [`/camera/wasm/${n}`, join(wasmDir, n)])));
      return { define: { __ASSET_MANIFEST__: JSON.stringify(manifest) } };
    },
    configResolved(c) {
      outDir = c.build.outDir;
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: ASSET_MANIFEST_FILE, source: JSON.stringify(manifest) });
    },
    async closeBundle() {
      await precompress(outDir);
    },
  };
};

// the commit problem reports name: BUILD_SHA from the image build (which has no .git), else this checkout's
function buildSha() {
  if (process.env.BUILD_SHA) return process.env.BUILD_SHA;
  try {
    return execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return 'unknown';
  }
}

export default defineConfig({
  root: '.',
  define: { __BUILD_SHA__: JSON.stringify(buildSha()) },
  plugins: [mediapipeWasm(), versionedAssets()],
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
    // the service worker keeps a fixed name at the root, so its scope is the whole site
    rolldownOptions: {
      input: { index: 'index.html', sw: 'src/sw.ts' },
      output: { entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js') },
    },
    // the mic AudioWorklet must be a real file (a data: URL would need a looser CSP)
    assetsInlineLimit: (file) => (file.includes('worklet') ? false : undefined),
  },
});

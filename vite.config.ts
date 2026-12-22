import { defineConfig } from 'vite';

// API_PORT lets parallel checkouts run their own session server
const api = `127.0.0.1:${process.env.API_PORT ?? '3000'}`;

export default defineConfig({
  root: '.',
  server: {
    proxy: {
      '/api': `http://${api}`,
      '/ws': { target: `ws://${api}`, ws: true },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // the mic AudioWorklet must be a real file (a data: URL would need a looser CSP)
    assetsInlineLimit: (file) => (file.includes('worklet') ? false : undefined),
  },
});

import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

export default mergeConfig(viteConfig, defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,js}', 'server/src/**/*.ts', 'shared/**/*.ts', 'tools/**/*.{ts,mjs}', 'scripts/**/*.ts'],
      exclude: [
        '**/*.test.{ts,mjs}', '**/test/**', '**/*.d.ts', // tests and their helpers
        // verification harnesses run by hand against real Chrome, a running server or live providers: test code, not product
        'scripts/check-*.ts', 'scripts/smoke-*.ts', 'tools/webgpu/page.ts', 'tools/webgpu/parity.ts',
        'tools/expressions/clips.ts', // films the client in a real Chrome
        'tools/icons/make.ts', // draws the icons in a real Chrome; server/test/web-meta.test.ts checks what it made
      ],
      reporter: ['text', 'json-summary', 'html'],
      // The floor only goes up: raise it when coverage rises (docs/architecture/testing.md). Never below 90 (branches 85).
      thresholds: { lines: 96, statements: 95, functions: 95, branches: 88 },
    },
  },
}));

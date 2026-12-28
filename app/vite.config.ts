/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// The app lives in app/ but bakes data/models.json + data/manifest.json from the
// repo root at build time (100% static, no runtime network calls). Allow Vite's
// dev server to serve files from the repo root.
const repoRoot = fileURLToPath(new URL('..', import.meta.url));

export default defineConfig({
  plugins: [react()],
  server: {
    fs: {
      allow: [repoRoot],
    },
  },
  test: {
    environment: 'jsdom',
    // Node 25+ has its own localStorage, which hides jsdom's.
    poolOptions: { forks: { execArgv: ['--no-experimental-webstorage'] } },
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
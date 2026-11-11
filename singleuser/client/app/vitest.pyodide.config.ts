// The release build of the app with the Pyodide host's real assets (npm run test:pyodide), in
// test/pyodide/: the root's npm run test:pyodide builds them first. Vite's build of the app takes
// a minute or two.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/pyodide/**/*.test.ts'],
    // The libraries' pinned releases, fetched first
    globalSetup: ['@microquant/pyodide-host/fetch-libraries'],
    testTimeout: 60_000,
    hookTimeout: 600_000,
  },
});

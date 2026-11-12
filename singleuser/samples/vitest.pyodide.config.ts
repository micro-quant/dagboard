// The snapshots' recording on Pyodide in Node (npm run test:pyodide, and npm run record, which
// writes them), in test/pyodide/. It needs the Pyodide host's assets: the root's npm run
// test:pyodide builds them first.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/pyodide/**/*.test.ts'],
    // The libraries' pinned releases, fetched first, and the libraries described, which the default
    // sources' repos serve (@microquant/monoserver/node)
    globalSetup: ['@microquant/pyodide-host/describe-libraries'],
    testTimeout: 300_000,
    hookTimeout: 120_000,
  },
});

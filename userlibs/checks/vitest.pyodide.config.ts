// The samples computed on Pyodide in Node (npm run test:pyodide), in test/pyodide/. It needs the
// Pyodide host's assets: the root's npm run test:pyodide builds them first.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/pyodide/**/*.test.ts'],
    // The libraries described first, which the default sources' repos serve (@microquant/monoserver/node)
    globalSetup: ['./test/pyodide/describe.ts'],
    testTimeout: 300_000,
    hookTimeout: 120_000,
  },
});

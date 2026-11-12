// The tests on Pyodide in Node (npm run test:pyodide), in test/pyodide/, which need the Pyodide
// host's assets: the root's npm run test:pyodide builds them first. Each test file starts a
// Pyodide host in a worker thread, which takes a few seconds, one file at a time.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/pyodide/**/*.test.ts'],
    // The libraries' pinned releases, fetched first, and the libraries described, which the default
    // sources' repos serve (src/node/default-repos.ts)
    globalSetup: ['@microquant/pyodide-host/describe-libraries'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});

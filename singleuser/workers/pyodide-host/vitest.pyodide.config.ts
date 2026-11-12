// The tests under Pyodide in Node (npm run test:pyodide), which need bridge-core-pyodide's packages in
// common/workers/pyodide/.pyodide/. Each test file starts the host in a worker thread, which
// takes a few seconds.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/pyodide/**/*.test.ts'],
    // The libraries' pinned releases, fetched first, and the libraries described (build/describe-libraries.ts)
    globalSetup: ['./build/describe-libraries.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});

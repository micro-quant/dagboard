// The unit tests, which need no Pyodide. The tests on Pyodide, in test/pyodide/, run with
// npm run test:pyodide (vitest.pyodide.config.ts). The global setup fetches the libraries' pinned
// releases first, which some tests read (@microquant/pyodide-host/fetch-libraries).
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';
import shared from '@microquant/workspace/vitest.config.mjs';

export default mergeConfig(shared, defineConfig({
  test: { exclude: [...configDefaults.exclude, 'test/pyodide/**'], globalSetup: ['@microquant/pyodide-host/fetch-libraries'] },
}));

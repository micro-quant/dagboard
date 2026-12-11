// The workspace's Vitest config, with what Vite's build defines and the aliases it resolves
// (vite.config.ts). The real release build, in test/pyodide/, runs with npm run test:pyodide
// (vitest.pyodide.config.ts).
import config from '@microquant/workspace/vitest.config.mjs';
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';
import { ALIASES } from './vite/aliases.ts';
import { docs } from './vite/docs.ts';

export default mergeConfig(
  config,
  defineConfig({
    define: {
      __APP_VERSION__: JSON.stringify('0.0.0-test'),
      __RELEASE__: 'null',
      __PYODIDE_PATH__: JSON.stringify('pyodide/'),
      __PYODIDE_RELEASES__: '{}',
      __WEBR_RELEASES__: '{}',
      // Pyodide's own files come from the assets
      __PYODIDE_CDN__: 'null',
      // The tests send no error report and count nothing
      __SENTRY_DSN__: 'null',
      __PLAUSIBLE_DOMAIN__: 'null',
      // and offer no cloud drive
      __DRIVES__: 'null',
      // or sign-in
      __ACCOUNT__: 'null',
      // or one-click sign-in to the git hosts
      __GIT_SIGN_IN__: 'null',
      // The hosted relay, which the tests reach only through their fake sockets
      __RELAY__: JSON.stringify('https://relay.dagboard.ai'),
      __PROVENANCE_TRUSTED_ROOT__: 'null',
      // and lists no default sources, since the app's pages run on a monoserver of the tests' own
      // that reads none (test/app.tsx); the tests of the default sources give them where they need
      // them (default-sources.test.ts, scope.test.ts)
      __DEFAULT_SOURCES__: '[]',
      __DEFAULT_SOURCE_TREES__: '{}',
    },
    // The docs' pages, which the app's routes load
    plugins: [docs()],
    resolve: { alias: ALIASES },
    // The app's tests load its pages and build it
    // after fetching the libraries' pinned releases, which they read (@microquant/pyodide-host/fetch-libraries)
    test: { testTimeout: 30_000, exclude: [...configDefaults.exclude, 'test/pyodide/**'], globalSetup: ['@microquant/pyodide-host/fetch-libraries'] },
  }),
);

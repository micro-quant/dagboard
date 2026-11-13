// The exhaustive-switch check, which the root's check:switches script runs over the packages it
// names. A switch over a union lists every member, or has a default that takes the rest on purpose,
// so that a member added to the union, such as a new oneof case in the contracts, shows every switch
// that must handle it.
//
// The rule reads types, so it runs on its own, without ESLint's cache: the workspace's lint caches
// each file's result by that file's contents alone, and would miss a switch whose union changed in
// another file. It runs as one process, where the packages' TypeScript programs share the files
// they have in common, with a 4 GB heap, and then over ui-core and the app shell in a second, since
// ui-core's program holds so much of the workspace that the two together need more than that heap.
// The app shell builds on ui-core, so its program adds little to the second. The script leaves out
// the app, whose program holds most of the rest: with ui-core's it would come close to that heap
// again, and in a process of its own it takes the workspace checks job past its time. It passes it
// all the same, and this config is ready for it:
//   npx eslint --no-warn-ignored -c common/workspace/eslint.switches.mjs singleuser/client/app
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';
import i18n from './eslint-i18n.mjs';

// ESLint fails on a disable comment that names a rule it doesn't know, even with the rule off. The
// packages' disable comments name the workspace's i18n rule and the app's React hooks rules, so
// this check loads the i18n plugin and stands in for the hooks plugin, which is the app's own
// dependency, with rules that do nothing.
const ignored = { create: () => ({}) };
const reactHooks = { rules: { 'exhaustive-deps': ignored, 'rules-of-hooks': ignored } };

export default defineConfig(
  // Config files sit outside some packages' tsconfig, and contracts' shared/ is generated
  globalIgnores(['**/dist/', '**/coverage/', '**/test-results/', '**/*.config.ts', 'common/contracts/shared/']),
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { '@typescript-eslint': tseslint.plugin },
    languageOptions: { parser: tseslint.parser, parserOptions: { projectService: true, tsconfigRootDir: process.cwd() } },
    // The packages' own lint checks their disable comments, for the rules this check leaves out
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    rules: { '@typescript-eslint/switch-exhaustiveness-check': ['error', { considerDefaultExhaustiveForUnions: true }] },
  },
  { plugins: { i18n, 'react-hooks': reactHooks } },
  {
    // The app's worker entries run with the worker's globals, so its tsconfig.json leaves them to
    // tsconfig.worker.json, which the project service doesn't look for
    files: ['singleuser/client/app/src/*.worker.ts'],
    languageOptions: {
      parserOptions: { projectService: false, project: 'singleuser/client/app/tsconfig.worker.json' },
    },
  },
);

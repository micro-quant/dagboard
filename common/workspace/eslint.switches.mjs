// The exhaustive-switch check, which the root's check:switches script runs over the packages it
// names. A switch over a union lists every member, or has a default that takes the rest on purpose,
// so that a member added to the union, such as a new oneof case in the contracts, shows every switch
// that must handle it.
//
// The rule reads types, so it runs on its own, without ESLint's cache: the workspace's lint caches
// each file's result by that file's contents alone, and would miss a switch whose union changed in
// another file. A package joins the list once its findings are fixed and the check still fits the
// workspace checks' time.
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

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
);

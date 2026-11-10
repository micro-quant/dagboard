// The module the app's `#paid` import takes in a build: the paid side's own, where the tree has it,
// in place of the free build's src/paid.ts, which package.json's `imports` names. The paid side is
// closed source, in a folder beside the app's that the open-source tree doesn't hold, so a build
// of the open-source tree is the free one. Its module exports `PAID`, as src/paid.ts does, typed by
// src/paid-slots.ts.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Alias } from 'vite';
import { REPO_ROOT } from './no-enterprise-modules.ts';

/** The paid side's module where `root`'s tree has it, or null for the free build's. */
export function paidModule(root = REPO_ROOT): string | null {
  const file = resolve(root, 'pro/app/src/paid.ts');
  return existsSync(file) ? file : null;
}

/** The alias that makes `#paid` the module `paid`, or none for the free build's. */
export function paidAlias(paid: string | null): Alias[] {
  return paid === null ? [] : [{ find: /^#paid$/, replacement: paid }];
}

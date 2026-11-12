// The module the app's `#paid` import takes in a build: the paid side's own, where the tree has it,
// in place of the free build's src/paid.ts, which package.json's `imports` names. The paid side is
// closed source, in a `pro/` folder at the repo's root that the open-source tree doesn't hold, so a
// build of the open-source tree is the free one. Its module exports `PAID`, as src/paid.ts does,
// typed by src/paid-slots.ts.
// The paid side's module reads its tables from its contracts package, in pro/contracts. The release
// puts `pro/` in the tree for its build only, and this repo's npm workspace doesn't list it, so
// node_modules has no such package: the build resolves the package's name and subpaths to that
// folder instead, from the package's own `exports`.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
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

/** The folder of the paid side's contracts package where `root`'s tree has it, or null. */
export function paidContracts(root = REPO_ROOT): string | null {
  const dir = resolve(root, 'pro/contracts');
  return existsSync(join(dir, 'package.json')) ? dir : null;
}

/** A regular expression that matches `text` as it is. */
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** What an `exports` entry names: its path, or its `import` or `default` condition's. */
function exportTarget(target: unknown): string | undefined {
  if (typeof target === 'string') return target;
  if (target !== null && typeof target === 'object') {
    const conditions = target as Record<string, unknown>;
    return exportTarget(conditions.import ?? conditions.default);
  }
  return undefined;
}

/**
 * The aliases that resolve the package in `dir`, by its package.json's name, and each subpath its
 * `exports` names, to that folder's files: a `*` subpath with the rest of the import. None for
 * null, or for a package with no name or no `exports` map.
 */
export function paidContractsAlias(dir: string | null): Alias[] {
  if (dir === null) return [];
  const { name, exports } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: string; exports?: unknown };
  if (typeof name !== 'string' || exports === null || typeof exports !== 'object') return [];
  const aliases: Alias[] = [];
  for (const [subpath, entry] of Object.entries(exports as Record<string, unknown>)) {
    const target = exportTarget(entry);
    if (!subpath.startsWith('.') || target === undefined) continue;
    const specifier = name + subpath.slice(1);
    // `$` in the folder's path would read as a replacement pattern
    const file = join(dir, target).replaceAll('$', '$$$$');
    if (subpath.includes('*')) {
      const [before, after] = specifier.split('*') as [string, string];
      aliases.push({ find: new RegExp(`^${literal(before)}(.+)${literal(after)}$`), replacement: file.replace('*', () => '$1') });
    } else {
      aliases.push({ find: new RegExp(`^${literal(specifier)}$`), replacement: file });
    }
  }
  return aliases;
}

// The module the build takes for `#paid`: the paid side's where the tree has it, and the free
// build's, which package.json's imports name, where it doesn't.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PAID } from '../src/paid.ts';
import { appConfig } from '../vite.config.ts';
import { paidAlias, paidModule } from '../vite/paid.ts';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A tree with the paid side's module, or without it. */
function tree(paid: boolean): string {
  const root = mkdtempSync(join(tmpdir(), 'paid-'));
  roots.push(root);
  if (paid) {
    mkdirSync(join(root, 'pro/app/src'), { recursive: true });
    writeFileSync(join(root, 'pro/app/src/paid.ts'), 'export const PAID = { offers: {}, marketplaces: [] };\n');
  }
  return root;
}

/** The aliases a config gives `#paid`. */
const paidAliases = (config: ReturnType<typeof appConfig>) =>
  (config.resolve?.alias as { find: RegExp | string; replacement: string }[]).filter(({ find }) => String(find) === String(/^#paid$/));

describe('the paid module', () => {
  it("is the paid side's where the tree has it", () => {
    const root = tree(true);
    expect(paidModule(root)).toBe(join(root, 'pro/app/src/paid.ts'));
    expect(paidAlias(paidModule(root))).toEqual([{ find: /^#paid$/, replacement: join(root, 'pro/app/src/paid.ts') }]);
  });

  it("is the free build's, with no alias, where the tree doesn't have it", () => {
    expect(paidModule(tree(false))).toBeNull();
    expect(paidAlias(null)).toEqual([]);
  });

  it('is what the config names', () => {
    expect(paidAliases(appConfig({ paid: '/elsewhere/paid.ts' })).map(({ replacement }) => replacement)).toEqual(['/elsewhere/paid.ts']);
    expect(paidAliases(appConfig({ paid: null }))).toEqual([]);
  });

  it("gives the free build every tier by invitation, no marketplace, no plan's model for AI credits, no plan's title, no invite request and no billing", () => {
    expect(PAID).toEqual({ offers: {}, marketplaces: [], rateCard: { models: [] }, planTitles: {}, interest: null, billing: null });
  });
});

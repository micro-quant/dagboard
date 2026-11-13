// The module the build takes for `#paid`: the paid side's where the tree has it, and the free
// build's, which package.json's imports name, where it doesn't. The paid side's module reads its
// contracts package from the tree's pro/contracts, which the workspace doesn't list.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { build } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';
import { PAID } from '../src/paid.ts';
import { appConfig } from '../vite.config.ts';
import { paidAlias, paidContracts, paidContractsAlias, paidModule } from '../vite/paid.ts';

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

/** Writes `files`, by path, under `root`. */
function write(root: string, files: Record<string, string>) {
  for (const [path, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), contents);
  }
}

/** The paid side's contracts package, as a tree has it in pro/contracts. */
const CONTRACTS = {
  'pro/contracts/package.json': JSON.stringify({
    name: '@microquant/pro-contracts',
    type: 'module',
    exports: { './offers': './src/offers.ts', './plans/*': './plans/*', './rates': { types: './src/rates.d.ts', import: './src/rates.ts' } },
  }),
  'pro/contracts/src/offers.ts': "export const OFFERS = { offers: { pro: 'paid-offer' } };\n",
  'pro/contracts/src/rates.ts': "export const RATES = { models: ['paid-model'] };\n",
  'pro/contracts/plans/plans.json': '{ "plans": [{ "id": "pro", "title": "paid-plan" }] }\n',
};

/** A small app whose page logs `#paid`, which its package.json maps to the free build's module. */
const APP = {
  'app/package.json': JSON.stringify({ name: 'app', type: 'module', imports: { '#paid': './free.ts' } }),
  'app/index.html': '<!doctype html><script type="module" src="./main.ts"></script>',
  'app/main.ts': "import { PAID } from '#paid';\nconsole.log(PAID);\n",
  'app/free.ts': "export const PAID = { offers: 'free-offers' };\n",
};

/** The paid side's module, which imports from its contracts package by name. */
const PAID_MODULE = {
  'pro/app/src/paid.ts': [
    "import { OFFERS } from '@microquant/pro-contracts/offers';",
    "import { RATES } from '@microquant/pro-contracts/rates';",
    "import plans from '@microquant/pro-contracts/plans/plans.json';",
    'export const PAID = { offers: OFFERS.offers, rates: RATES, plans: plans.plans };',
    '',
  ].join('\n'),
};

/** The JavaScript that `root`'s app builds to, with the aliases the build gives `root`'s tree. */
async function built(root: string, aliases = [...paidAlias(paidModule(root)), ...paidContractsAlias(paidContracts(root))]): Promise<string> {
  await build({ root: join(root, 'app'), configFile: false, logLevel: 'silent', resolve: { alias: aliases }, build: { outDir: join(root, 'dist') } });
  const assets = join(root, 'dist', 'assets');
  return readdirSync(assets)
    .filter((file) => file.endsWith('.js'))
    .map((file) => readFileSync(join(assets, file), 'utf8'))
    .join('\n');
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

  it("resolves the paid side's contracts package from the tree's pro/contracts, by its exports", () => {
    const root = tree(false);
    write(root, CONTRACTS);
    const dir = join(root, 'pro/contracts');
    expect(paidContracts(root)).toBe(dir);
    const aliases = paidContractsAlias(dir) as { find: RegExp; replacement: string }[];
    const resolved = (specifier: string) => {
      const alias = aliases.find(({ find }) => find.test(specifier));
      return alias && specifier.replace(alias.find, alias.replacement);
    };
    expect(resolved('@microquant/pro-contracts/offers')).toBe(join(dir, 'src/offers.ts'));
    expect(resolved('@microquant/pro-contracts/rates')).toBe(join(dir, 'src/rates.ts'));
    expect(resolved('@microquant/pro-contracts/plans/plans.json')).toBe(join(dir, 'plans/plans.json'));
    expect(resolved('@microquant/pro-contracts/offers/more')).toBeUndefined();
    expect(resolved('@microquant/pro-contracts-other/offers')).toBeUndefined();
  });

  it('resolves no contracts package where the tree has none', () => {
    expect(paidContracts(tree(true))).toBeNull();
    expect(paidContractsAlias(null)).toEqual([]);
  });

  it('is the contracts package the config names', () => {
    const root = tree(false);
    write(root, CONTRACTS);
    const contractAliases = (config: ReturnType<typeof appConfig>) =>
      (config.resolve?.alias as { find: RegExp | string; replacement: string }[]).filter(({ find }) => String(find).includes('pro-contracts'));
    expect(contractAliases(appConfig({ paidContracts: join(root, 'pro/contracts') }))).toHaveLength(3);
    expect(contractAliases(appConfig({ paidContracts: null }))).toEqual([]);
  });

  it("builds the paid side's tables into a tree that has pro/, and the free build's into one that doesn't", async () => {
    const paid = tree(false);
    write(paid, { ...APP, ...PAID_MODULE, ...CONTRACTS });
    const code = await built(paid);
    expect(code).toContain('paid-offer');
    expect(code).toContain('paid-model');
    expect(code).toContain('paid-plan');
    expect(code).not.toContain('free-offers');

    const free = tree(false);
    write(free, APP);
    const freeCode = await built(free);
    expect(freeCode).toContain('free-offers');
    expect(freeCode).not.toContain('paid-');
  });

  it("fails to build the paid side without its contracts package's aliases", async () => {
    const root = tree(false);
    write(root, { ...APP, ...PAID_MODULE, ...CONTRACTS });
    await expect(built(root, paidAlias(paidModule(root)))).rejects.toThrow(/pro-contracts/);
  });

  it("gives the free build every tier by invitation, no marketplace, no plan's model for AI credits, no plan's title, no invite request, no billing and no paid screens", () => {
    expect(PAID).toEqual({ offers: {}, marketplaces: [], rateCard: { models: [] }, planTitles: {}, interest: null, billing: null, ui: null });
  });
});

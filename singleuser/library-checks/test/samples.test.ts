// The samples' checks that need no Pyodide: the library's own samples are valid dagboards
// that its index lists, naming its bricks by relative reference; and, on a library made for each
// test, what each check finds. test/pyodide/ checks the samples' API with their bricks' metadata,
// and computes them.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { writeDgb } from '@microquant/contracts/dgb';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import type { FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import { afterEach, describe, expect, it } from 'vitest';
import { rLibraries, rLibraryFolder } from '../src/r.ts';
import { apiProblems, describedBricks, libraryFolders, libraryNames, readSamples, sampleBrickIds } from '../src/samples.ts';

describe("the library's samples", () => {
  it('are valid dagboards that the index lists, naming only its bricks, by relative reference', () => {
    const { samples, problems } = readSamples();
    expect(problems).toEqual([]);
    expect(samples.length).toBeGreaterThan(0);
  });

  it("name the libraries' bricks by the app's ids", () => {
    expect(libraryNames()).toEqual(['brickutils', 'examples', 'rexamples']);
    const ids = readSamples().samples.flatMap((sample) => Object.values(sample.dagboard.dag?.nodes ?? {}).flatMap((node) => node.function?.functionId ?? []));
    expect(ids.every((id) => /^_root\.lib\/(brickutils|examples|rexamples)\/[\w.]+$/.test(id))).toBe(true);
  });
});

// A library's root made for a test: py/alpha, whose bricks are stats.mean and stats.total, and the samples it's given
let root: string;

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

function library(files: Record<string, string>) {
  root = mkdtempSync(join(tmpdir(), 'library-checks-'));
  const all = { 'py/alpha/pyproject.toml': '[project]\nname = "test-alpha"\n\n[tool.bricks]\nname = "alpha"\n', 'dagboards/README.md': '# Samples\n', ...files };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

describe("a library root's libraries", () => {
  it("are found in either layout: py/<name> and r/<name>, or <name>/py and <name>/r, as the samples' release unpacks", () => {
    library({
      'beta/py/pyproject.toml': '[project]\nname = "test-beta"\n\n[tool.bricks]\nname = "beta"\n',
      'beta/r/DESCRIPTION': 'Package: rbeta\nVersion: 1.0.0\n',
      'beta/r/inst/bricks/fit.R': 'handle <- function(x) x\n',
      'r/gamma/DESCRIPTION': 'Package: gamma\nVersion: 1.0.0\n',
      'r/gamma/inst/bricks/fit.R': 'handle <- function(x) x\n',
    });
    expect(libraryFolders(root, 'py')).toEqual([join(root, 'py', 'alpha'), join(root, 'beta', 'py')]);
    expect(libraryFolders(root, 'r')).toEqual([join(root, 'beta', 'r'), join(root, 'r', 'gamma')]);
    expect(libraryNames(root)).toEqual(['alpha', 'beta', 'gamma', 'rbeta']);
    expect(rLibraries(root).map(({ name }) => name)).toEqual(['gamma', 'rbeta']);
    expect(rLibraryFolder(root, 'rbeta')).toBe(join(root, 'beta', 'r'));
  });

  it("are found in a workspace in format 4, whose settings.json names its libraries, in logicbricks/", () => {
    library({
      'delta/settings.json': '{"format": 4, "version": "1.0.0", "library": {"python": "delta", "r": "rdelta"}}\n',
      'delta/logicbricks/python/delta/__init__.py': '',
      'delta/logicbricks/python/delta/stats/mean.py': 'def handle(x: float) -> float:\n    return x\n',
      'delta/logicbricks/r/rdelta/DESCRIPTION': 'Package: rdelta\nVersion: 1.0.0\n',
      'delta/logicbricks/r/rdelta/inst/bricks/fit.R': 'handle <- function(x) x\n',
    });
    expect(libraryFolders(root, 'py')).toEqual([join(root, 'py', 'alpha'), join(root, 'delta', 'logicbricks', 'python', 'delta')]);
    expect(libraryFolders(root, 'r')).toEqual([join(root, 'delta', 'logicbricks', 'r', 'rdelta')]);
    expect(libraryNames(root)).toEqual(['alpha', 'delta', 'rdelta']);
    expect(rLibraryFolder(root, 'rdelta')).toBe(join(root, 'delta', 'logicbricks', 'r', 'rdelta'));
  });
});

const FLOATS = { scalar: 'FLOAT' } as const;

/** A dagboard whose one node runs `functionId` with an input `values`, as a sample names it. */
function dagboard(functionId: string, input = 'values'): DagboardJson {
  return {
    dag: {
      nodes: {
        1: { function: { functionId, inputs: [{ name: input, spec: { dataType: FLOATS } }], outputs: [{ spec: { dataType: { scalar: 'FLOAT' } } }] } },
      },
    },
  } as DagboardJson;
}

const dgb = (title: string, board: DagboardJson) => writeDgb({ title, dagboard: board }, sampleBrickIds(['alpha']));
const index = (...samples: { id: string; file: string }[]) => `${JSON.stringify({ samples })}\n`;

describe('readSamples', () => {
  it("reads each sample of the index, with the app's brick ids", () => {
    const { samples, problems } = readSamples(library({ 'dagboards/index.json': index({ id: 'Mean', file: 'mean' }), 'dagboards/Mean.dgb': dgb('Mean', dagboard('_root.lib/alpha/stats.mean')) }));
    expect(problems).toEqual([]);
    expect(samples.map(({ id, file }) => ({ id, file }))).toEqual([{ id: 'Mean', file: 'mean' }]);
    expect(samples[0]?.dagboard.dag?.nodes?.[1]?.function?.functionId).toBe('_root.lib/alpha/stats.mean');
  });

  it('finds a sample with no file, a file the index leaves out, a repeated entry and answers for no sample', () => {
    const { problems } = readSamples(library({
      'dagboards/index.json': index({ id: 'Mean', file: 'mean' }, { id: 'Gone', file: 'gone' }, { id: 'Mean', file: 'mean' }),
      'dagboards/Mean.dgb': dgb('Mean', dagboard('_root.lib/alpha/stats.mean')),
      'dagboards/Total.dgb': dgb('Total', dagboard('_root.lib/alpha/stats.total')),
      'answers/old.json': '{}\n',
    }));
    expect(problems).toEqual([
      '"Gone" has no dagboards/Gone.dgb',
      'dagboards/index.json\'s sample 3\'s id, "Mean", is another sample\'s',
      'dagboards/index.json\'s sample 3\'s file, "mean", is another sample\'s',
      'dagboards/Total.dgb isn\'t in dagboards/index.json',
      'answers/old.json answers no sample: dagboards/index.json has no sample whose file is "old"',
    ]);
  });

  it("finds a file that isn't a dagboard, or another sample's", () => {
    const { samples, problems } = readSamples(library({
      'dagboards/index.json': index({ id: 'Mean', file: 'mean' }, { id: 'Total', file: 'total' }),
      'dagboards/Mean.dgb': '{"format": "dgb/1"}\n',
      'dagboards/Total.dgb': dgb('Sum', dagboard('_root.lib/alpha/stats.total')),
    }));
    expect(samples.map(({ id }) => id)).toEqual(['Total']);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/^dagboards\/Mean\.dgb: the file isn't a valid dgb\/1 dagboard/);
    expect(problems[1]).toBe('dagboards/Total.dgb holds the dagboard "Sum", not "Total"');
  });

  it('finds a brick named by its full id, or of a library the root lacks', () => {
    const board = dagboard('_root.lib/alpha/stats.mean');
    board.dag!.nodes![2] = { function: { functionId: 'beta.cast', inputs: [], outputs: [] } };
    const text = dgb('Mean', board).replace('"alpha.stats.mean"', '"_root.lib/alpha/stats.mean"');
    const { problems } = readSamples(library({ 'dagboards/index.json': index({ id: 'Mean', file: 'mean' }), 'dagboards/Mean.dgb': text }));
    expect(problems).toEqual([
      'dagboards/Mean.dgb names _root.lib/alpha/stats.mean: a sample names a brick by its relative reference, <library>.<module.path>',
      "dagboards/Mean.dgb names beta.cast, which isn't a brick of this library's libraries",
    ]);
  });

  it('finds an index that lists no samples', () => {
    expect(readSamples(library({ 'dagboards/index.json': '[]\n' })).problems).toEqual(['dagboards/index.json has no "samples" list']);
  });
});

describe('apiProblems', () => {
  const ids = sampleBrickIds(['alpha']);
  const mean: FunctionMetadataJson = { inputs: [{ name: 'values', spec: { dataType: FLOATS } }], outputs: [{ dataType: { scalar: 'FLOAT' } }] };
  const sample = (board: DagboardJson) => ({ id: 'Mean', file: 'mean', dagboard: board });

  it('finds nothing when every node fits its brick', () => {
    expect(apiProblems(sample(dagboard('_root.lib/alpha/stats.mean')), new Map([['_root.lib/alpha/stats.mean', mean]]), ids)).toEqual([]);
  });

  it('finds a sample naming a brick the library no longer has', () => {
    expect(apiProblems(sample(dagboard('_root.lib/alpha/stats.median')), new Map([['_root.lib/alpha/stats.mean', mean]]), ids))
      .toEqual(['"Mean", node 1 (alpha.stats.median): the library has no such brick']);
  });

  it('finds a sample wired to an input the brick no longer has', () => {
    const renamed: FunctionMetadataJson = { ...mean, inputs: [{ name: 'x', spec: { dataType: FLOATS } }] };
    expect(apiProblems(sample(dagboard('_root.lib/alpha/stats.mean')), new Map([['_root.lib/alpha/stats.mean', renamed]]), ids))
      .toEqual(["\"Mean\", node 1 (alpha.stats.mean) doesn't fit its brick: input x is new, input values is gone"]);
  });
});

describe('describedBricks', () => {
  it("gives the metadata of each brick the libraries' files describe, by the app's id", () => {
    const files = [{ name: 'alpha', bricks: [{ path: 'stats.mean', info: { metadata: { doc: 'The mean' } } }] }];
    expect(describedBricks(files)).toEqual(new Map([['_root.lib/alpha/stats.mean', { doc: 'The mean' }]]));
  });
});

// The Pyodide host started from its assets (build/assets.ts, which npm run test:pyodide runs first)
// in a worker thread (node-assets.ts), with the libraries' packages in Start's packages, as the
// monoserver gives them from its default sources' repos (libraries.ts): a library's bricks import
// from those files, the assets hold no wheel of it, the packages its modules import still load when
// a brick first imports them, its data files are beside its modules, the modules a browser can't
// run and its tests aren't there, and every brick of every library runs with its fixtures, as its
// description gives them.

import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { outputOf, TestHost } from './calls.ts';
import { LIBRARY_FILES, libraryFile, PACKAGES, WHEELS } from './libraries.ts';

const DIST = fileURLToPath(new URL('../../dist/', import.meta.url));

let host: TestHost;

beforeAll(async () => {
  host = await TestHost.start(new URL('./node-assets.ts', import.meta.url), { assets: DIST, packages: PACKAGES });
});

afterAll(() => host?.close());

const text = (response: Awaited<ReturnType<TestHost['temporary']>>): string => {
  const output = outputOf(response) as { scalar?: { string?: string } };
  if (output.scalar?.string === undefined) {
    throw new Error(`the brick failed: ${JSON.stringify(output)}`);
  }
  return output.scalar.string;
};

// The distributions installed in the worker, by their names in the lock
const installed = async (): Promise<string[]> => text(await host.temporary(`from importlib.metadata import distributions
import re


def handle() -> str:
    return " ".join(sorted({re.sub(r"[-_.]+", "-", d.metadata["Name"]).lower() for d in distributions()}))
`)).split(' ');

const withFixtures = (library: string, path: string) => {
  const file = libraryFile(library);
  const brick = file.bricks.find((b) => b.path === path);
  if (brick === undefined) {
    throw new Error(`${library} has no brick ${path}`);
  }
  const fixtures = (brick.info.metadata.inputs ?? []).filter((input) => input.spec?.fixture !== undefined);
  return host.library(`${file.package}.${path}`, Object.fromEntries(fixtures.map((input) => [input.name, input.spec!.fixture!])));
};

// As in assets.test.ts: requests can't reach the network from Pyodide in Node without JSPI, and two examples raise on purpose
const EXPECTED_FAILURES = [/urllib3 only works in Node\.js/, /^Exception: Basic Exception /];

describe("the Pyodide host, with the libraries' packages in Start's", () => {
  it("runs a library's brick from Start's packages, and loads none of the lock's wheels of the libraries", async () => {
    expect(PACKAGES.length).toBeGreaterThan(100);
    expect(outputOf(await withFixtures('brickutils', 'array.merge_str_arrays'))).toEqual({
      series: { values: { strings: { items: ['AAPL', 'MSFT', 'IBM'] } } },
    });
    const where = `import brickutils.array.merge_str_arrays as brick
import examples


def handle() -> str:
    return " ".join([brick.__file__, examples.__file__])
`;
    expect(text(await host.temporary(where))).toBe('/mq/packages/brickutils/array/merge_str_arrays.py /mq/packages/examples/__init__.py');
    expect((await installed()).filter((name) => WHEELS.includes(name))).toEqual([]);
  });

  it("loads the packages a library's modules import when a brick first imports them, and its data files are beside its modules", async () => {
    // fx_ts names neither requests nor cachetools: its client module, which it imports, does
    const feed = 'import examples.feeds.frankfurter.fx_ts as fx_ts\n\n\ndef handle() -> str:\n    return fx_ts.__name__\n';
    expect(text(await host.temporary(feed))).toBe('examples.feeds.frankfurter.fx_ts');
    expect(await installed()).toEqual(expect.arrayContaining(['requests', 'urllib3', 'cachetools']));
    const data = `import os

import examples.utils.df.read_csv as read_csv


def handle() -> str:
    return " ".join(sorted(os.listdir(read_csv.DATA_DIR)))
`;
    expect(text(await host.temporary(data))).toContain('positions.csv');
    expect((await installed()).filter((name) => WHEELS.includes(name))).toEqual([]);
  });

  it("holds none of the modules a library's browser-exclude lists, and none of its tests", async () => {
    const found = `import importlib.util


def handle() -> str:
    paths = ['examples.feeds.frankfurter', 'examples.feeds.yfinance', 'examples.db.sqlite', 'examples.db.duckdb', 'examples.tests', 'brickutils.series.filter_test']
    return " ".join(path for path in paths if importlib.util.find_spec(path) is not None)
`;
    expect(text(await host.temporary(found))).toBe('examples.feeds.frankfurter examples.db.sqlite');
  });

  it('runs every brick of every library with its fixtures, with neither wheel loaded', async () => {
    const libraries = [...LIBRARY_FILES.keys()];
    expect(libraries).toEqual(['brickutils', 'examples']);
    const ran: string[] = [];
    const failed: string[] = [];
    for (const library of libraries) {
      for (const { path } of libraryFile(library).bricks) {
        const { union } = await withFixtures(library, path);
        if (union.case === 'outputs') {
          ran.push(path);
        } else if (union.case !== 'error' || !EXPECTED_FAILURES.some((reason) => reason.test(union.value.message))) {
          failed.push(`${library} ${path}: ${JSON.stringify(union.value)}`);
        }
      }
    }
    expect(failed).toEqual([]);
    expect(ran.length).toBeGreaterThan(90);
    expect((await installed()).filter((name) => WHEELS.includes(name))).toEqual([]);
  }, 300_000);
});

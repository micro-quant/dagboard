// The Pyodide host started from its assets (build/assets.ts, which npm run test:pyodide runs
// first) in a worker thread (node-assets.ts), with the process in America/New_York, and the
// libraries' packages in Start's (libraries.ts): the lock lists what src/packages.json lists, and
// no library, a worker starts with bridge-core and the host's module only, all of it precompiled,
// what a library's modules import loads when a brick first imports it, and so do ta, which the
// assets build from its sdist, the analytics libraries and the file readers, and the keyless API
// bricks send what a browser sends across origins without asking first. start-packages.test.ts
// runs every brick of every library.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ValueJson } from '@microquant/contracts/shared/wire_types';
import type { Lockfile } from 'pyodide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { outputOf, TestHost } from './calls.ts';
import { libraryFile, PACKAGES as START_PACKAGES, WHEELS } from './libraries.ts';

const DIST = fileURLToPath(new URL('../../dist/', import.meta.url));
const PACKAGES = JSON.parse(readFileSync(new URL('../../src/packages.json', import.meta.url), 'utf8')) as { name: string; version: string }[];

let host: TestHost;

beforeAll(async () => {
  host = await TestHost.start(new URL('./node-assets.ts', import.meta.url), { assets: DIST, packages: START_PACKAGES });
});

afterAll(() => host.close());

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

// Runs a library's brick with its fixtures, and `values` instead of some
const withFixtures = (library: string, path: string, values: Record<string, ValueJson> = {}) => {
  const file = libraryFile(library);
  const brick = file.bricks.find((b) => b.path === path);
  if (brick === undefined) {
    throw new Error(`${library} has no brick ${path}`);
  }
  const fixtures = (brick.info.metadata.inputs ?? []).filter((input) => input.spec?.fixture !== undefined);
  return host.library(`${file.package}.${path}`, { ...Object.fromEntries(fixtures.map((input) => [input.name, input.spec!.fixture!])), ...values });
};

const START = ['bridge-core', 'numpy', 'pandas', 'protobuf', 'pyodide-host', 'python-dateutil', 'pytz', 'six'];

describe('the Pyodide host, started from its assets', () => {
  it('lists in its lock the packages that the runtime catalogue pins, with no library, and ta depending on numpy and pandas only', () => {
    const lock = JSON.parse(readFileSync(`${DIST}pyodide-lock.json`, 'utf8')) as Lockfile;
    expect(Object.values(lock.packages).map(({ name, version }) => ({ name, version }))).toEqual(PACKAGES);
    expect(Object.keys(lock.packages).filter((name) => WHEELS.includes(name))).toEqual([]);
    expect(lock.packages.ta).toMatchObject({ depends: ['numpy', 'pandas'], imports: ['ta'] });
    expect(lock.packages['networkx']?.depends).toEqual([]);
    expect(Object.keys(lock.packages)).not.toContain('matplotlib');
  });

  it("starts with bridge-core and the host's module only, precompiled", async () => {
    expect(await installed()).toEqual(START);
    const files = text(await host.temporary(`import importlib.util
import json
import os

import bridge_core
import numpy


def handle() -> str:
    return " ".join([json.__file__, numpy.__file__, str(os.path.exists(importlib.util.cache_from_source(bridge_core.__file__)))])
`));
    expect(files).toBe('/lib/python314.zip/json/__init__.pyc /lib/python3.14/site-packages/numpy/__init__.pyc True');
  });

  it("runs a library's brick from Start's packages, loads tzdata on the first that imports pandas, and what a library's modules import when a brick first imports them", async () => {
    expect(outputOf(await withFixtures('brickutils', 'array.merge_str_arrays'))).toEqual({
      series: { values: { strings: { items: ['AAPL', 'MSFT', 'IBM'] } } },
    });
    expect(await installed()).toEqual(START);

    // tzdata loads for a brick that imports pandas, which reads a time zone it names through
    // zoneinfo, as for one that imports zoneinfo
    const zone = `import pandas as pd


def handle() -> str:
    ts = pd.Series([1.0], index=pd.DatetimeIndex(['2024-01-02 12:00'], tz='UTC'))
    return str(ts.tz_convert('America/New_York').index[0])
`;
    expect(text(await host.temporary(zone))).toBe('2024-01-02 07:00:00-05:00');
    expect(await installed()).toEqual([...START, 'tzdata'].sort());

    // fx_ts names neither requests nor cachetools: its client module, which it imports, does
    const feed = 'import examples.feeds.frankfurter.fx_ts as fx_ts\n\n\ndef handle() -> str:\n    return fx_ts.__name__\n';
    expect(text(await host.temporary(feed))).toBe('examples.feeds.frankfurter.fx_ts');
    expect(await installed()).toEqual(expect.arrayContaining(['requests', 'urllib3', 'cachetools']));
    expect(await installed()).not.toContain('scipy');
    expect((await installed()).filter((name) => WHEELS.includes(name))).toEqual([]);
  });

  it('loads ta, scipy and networkx only for the bricks that import them', async () => {
    const before = await installed();
    expect(before).not.toContain('ta');
    const midnight = await withFixtures('examples', 'utils.datetime.from_date', { timezone: { scalar: { string: 'America/New_York' } } });
    expect(outputOf(midnight)).toEqual({ scalar: { timestamp: '2024-01-02T05:00:00Z' } });
    expect((await withFixtures('examples', 'ta.simple_moving_avg')).union.case).toBe('outputs');
    expect(await installed()).toContain('ta');

    expect((await withFixtures('examples', 'graph.minimum_spanning_tree')).union.case).toBe('outputs');
    expect(await installed()).toContain('networkx');
    expect(await installed()).not.toContain('scipy');
    expect((await withFixtures('examples', 'stats.ols')).union.case).toBe('outputs');
    expect(await installed()).toContain('scipy');
  });

  it('loads the analytics libraries when a brick imports them: statsmodels and scikit-learn', async () => {
    const before = await installed();
    expect(before).not.toContain('statsmodels');
    expect(before).not.toContain('scikit-learn');
    const fit = `import numpy as np
import statsmodels.api as sm
from sklearn.linear_model import LinearRegression


def handle() -> str:
    x = np.arange(10.0)
    y = 3 * x + 2
    ols = sm.OLS(y, sm.add_constant(x)).fit()
    regression = LinearRegression().fit(x.reshape(-1, 1), y)
    return " ".join(f"{value:.3f}" for value in [*ols.params, regression.intercept_, regression.coef_[0]])
`;
    expect(text(await host.temporary(fit))).toBe('2.000 3.000 2.000 3.000');
    expect(await installed()).toEqual(expect.arrayContaining(['statsmodels', 'patsy', 'scikit-learn', 'joblib', 'threadpoolctl']));
  });

  it("reads Excel and Parquet files with python-calamine and pyarrow, each loaded when a brick first imports it, and SQLite databases with the standard library's sqlite3", async () => {
    const before = await installed();
    for (const name of ['python-calamine', 'pyarrow']) {
      expect(before).not.toContain(name);
    }
    // The SQLite bricks read the samples database, and import neither reader: Pyodide 314 keeps sqlite3 in its standard library
    expect((await withFixtures('examples', 'db.sqlite.query')).union.case).toBe('outputs');
    expect(await installed()).not.toContain('pyarrow');

    const files = text(await host.temporary(`import io
import zipfile

import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq

import examples.files.read_table as read_table

SHEET = ('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
         '<row r="1"><c r="A1" t="inlineStr"><is><t>day</t></is></c><c r="B1" t="inlineStr"><is><t>close</t></is></c></row>'
         '<row r="2"><c r="A2" t="inlineStr"><is><t>2024-01-02</t></is></c><c r="B2"><v>1.5</v></c></row>'
         '<row r="3"><c r="A3" t="inlineStr"><is><t>2024-01-03</t></is></c><c r="B3"><v>2.25</v></c></row>'
         '</sheetData></worksheet>')
RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PARTS = {
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                           '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                           '<Default Extension="xml" ContentType="application/xml"/>'
                           '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
                           '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': f'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="{RELS}"><sheets><sheet name="Prices" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{RELS}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': SHEET,
}


def handle() -> str:
    book = io.BytesIO()
    with zipfile.ZipFile(book, 'w') as z:
        for name, xml in PARTS.items():
            z.writestr(name, xml)
    parquet = io.BytesIO()
    pq.write_table(pa.table({'id': ['a', 'b'], 'value': [1.0, 2.0]}), parquet)
    excel = read_table.handle(file=book.getvalue(), sheet='prices', types={'day': 'date'})
    table = read_table.handle(file=parquet.getvalue())
    return f"{list(excel.columns)} {excel['close'].sum()} {type(excel['day'][0]).__name__} {list(table['id'])} {table['value'].sum()}"
`));
    expect(files).toBe("['day', 'close'] 3.75 Timestamp ['a', 'b'] 3.0");
    expect(await installed()).toEqual(expect.arrayContaining(['python-calamine', 'pyarrow']));
  });

  it("sends each keyless API brick's requests as a browser sends them across origins without asking first: a GET with no header but Accept", async () => {
    const bricks = ['carbon_intensity.intensity_ts', 'coingecko.close_ts', 'coingecko.markets', 'github.releases', 'github.repos', 'global_temp.monthly_ts',
      'openmeteo.daily_ts', 'openmeteo.hourly_ts', 'openmeteo.places', 'restcountries.countries', 'usgs.earthquakes', 'wikipedia.pageviews_ts',
      'wikipedia.top_articles', 'worldbank.countries', 'worldbank.indicator_ts', 'worldbank.indicators', 'worldbank.panel'];
    expect(libraryFile('examples').bricks.map((b) => b.path).filter((path) => path.startsWith('apis.')).sort()).toEqual(bricks.map((b) => `apis.${b}`));
    // urllib3 sends a request through the browser's fetch or XMLHttpRequest here: this records
    // what it would send, and fails it, as an unreachable host would
    const sent = JSON.parse(text(await host.temporary(`import json

import urllib3.contrib.emscripten.connection as connection
from urllib3.contrib.emscripten.fetch import HEADERS_TO_IGNORE, _RequestError

${bricks.map((b) => `import examples.apis.${b}`).join('\n')}

sent = []


def record(request):
    headers = {k.lower(): v for k, v in request.headers.items() if k.lower() not in HEADERS_TO_IGNORE}
    sent.append({'method': request.method, 'url': request.url, 'headers': headers})
    raise _RequestError('recorded', request=request)


def handle() -> str:
    send, stream = connection.send_request, connection.send_streaming_request
    connection.send_request = record
    connection.send_streaming_request = lambda request: None
    found = {}
    try:
        for path in ${JSON.stringify(bricks)}:
            module = __import__('examples.apis.' + path, fromlist=['handle'])
            sent.clear()
            try:
                module.handle(**module.input_fixtures)
            except ConnectionError:
                pass
            found[path] = list(sent)
    finally:
        connection.send_request, connection.send_streaming_request = send, stream
    return json.dumps(found)
`))) as Record<string, { method: string; url: string; headers: Record<string, string> }[]>;
    for (const brick of bricks) {
      expect(sent[brick], brick).toHaveLength(1);
      const [request] = sent[brick]!;
      expect(request.method, brick).toBe('GET');
      expect(request.url, brick).toMatch(/^https:\/\/[a-z.-]+\.(com|org|gov|uk)(:443)?\//);
      // Accept is CORS-safelisted; a browser drops Accept-Encoding and Connection, which a page can't set
      expect(Object.keys(request.headers).filter((name) => !['accept-encoding', 'connection'].includes(name)), brick).toEqual(['accept']);
      expect(request.headers.accept, brick).toMatch(/^(application\/(json|vnd\.github\+json)|text\/(csv|plain))$/);
    }
  });
});

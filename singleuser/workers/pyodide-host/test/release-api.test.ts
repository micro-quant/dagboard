// The default library's release API check: what release.py reads to choose a semver
// release, from brick-api.ts's releaseApiCheck, and the command it runs.

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { NamedInputSpecJson } from '@microquant/contracts/shared/dag';
import type { FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import { describe, expect, it } from 'vitest';
import { apiChange, apiChanges } from '../build/release-api.ts';

// An input of a float series, or of an int with a default
function input(name: string, defaultValue?: number): NamedInputSpecJson {
  return defaultValue === undefined
    ? { name, spec: { dataType: { series: { container: 'SERIES', values: 'FLOAT' } } } }
    : { name, spec: { dataType: { scalar: 'INT' }, defaultValue: { scalar: { int: String(defaultValue) } } } };
}

function metadata(inputs: NamedInputSpecJson[], outputs = ['fit']): FunctionMetadataJson {
  return { inputs, outputs: outputs.map((name) => ({ name, dataType: { series: { container: 'SERIES', values: 'FLOAT' } } })), doc: 'a brick' };
}

const FIT = metadata([input('prices'), input('window', 20)]);

describe('apiChange', () => {
  it('is same when only the code changed', () => {
    expect(apiChange({ before: FIT, after: metadata([input('prices'), input('window', 20)]) })).toBe('same');
  });

  it('is compatible when the API only grew', () => {
    expect(apiChange({ before: FIT, after: metadata([...FIT.inputs!, input('alpha', 1)]) })).toBe('compatible');
    expect(apiChange({ before: FIT, after: metadata(FIT.inputs!, ['fit', 'residuals']) })).toBe('compatible');
    expect(apiChange({ before: FIT, after: metadata([input('prices'), input('window', 30)]) })).toBe('compatible');
  });

  it('is breaking when a slot went away or a required input came', () => {
    expect(apiChange({ before: FIT, after: metadata([input('prices')]) })).toBe('breaking');
    expect(apiChange({ before: FIT, after: metadata([...FIT.inputs!, input('alpha')]) })).toBe('breaking');
    expect(apiChange({ before: FIT, after: metadata(FIT.inputs!, []) })).toBe('breaking');
  });

  it('is breaking when the brick went away', () => {
    expect(apiChange({ before: FIT, after: null })).toBe('breaking');
  });
});

// db.bigquery.call_procedure's metadata, as release.py hands it over: its params input, a
// Dict[str, str] that defaults to None, with its MAP container, and an input of a dataframe whose
// fixture's row index has no values, which protobuf's JSON leaves out
function callProcedure(params: NamedInputSpecJson['spec'] = {}): FunctionMetadataJson {
  const table = { dataframe: { rowsIndex: [], colsIndex: [], arrays: [] } };
  return {
    inputs: [
      { name: 'procedure', spec: { dataType: { scalar: 'STRING' }, fixture: { scalar: { string: 'reports.refresh_month' } } } },
      {
        name: 'params',
        spec: {
          dataType: { multimap: { values: 'STRING', container: 'MAP' } },
          defaultValue: { none: {} },
          fixture: { multimap: { strings: { items: [{ name: 'month', value: '2024-01-01' }] } } },
          ...params,
        },
      },
      {
        name: 'rows',
        spec: {
          dataType: table,
          defaultValue: { none: {} },
          fixture: {
            dataframe: {
              rowsIndex: { dimensions: [{ size: 1, name: '' }] },
              colsIndex: { dimensions: [{ values: { strings: { items: ['team'] } }, size: 1, name: '' }] },
              arrays: [{ strings: { items: ['Arsenal FC'] } }],
            },
          },
        },
      },
    ],
    outputs: [{ name: '', dataType: table }],
    cache: 'never',
  };
}

describe('a brick with a Dict input that defaults to None', () => {
  it('compares its API', () => {
    expect(apiChange({ before: callProcedure(), after: callProcedure() })).toBe('same');
    expect(apiChange({ before: callProcedure(), after: callProcedure({ defaultValue: undefined }) })).toBe('compatible');
    expect(apiChange({ before: callProcedure(), after: callProcedure({ dataType: { multimap: { values: 'STRING', container: 'MULTIMAP' } } }) })).toBe('breaking');
  });
});

// An R brick, whose roxygen tags give its inputs and outputs
function rBrick(params: string, tags = "#' @param prices timeseries(numeric) The prices\n#' @param window integer The window\n"): string {
  return `#' A fit\n${tags}#' @return timeseries(numeric)\nhandle <- function(${params}) {\n  prices\n}\n`;
}

describe('an R brick', () => {
  it('compares the APIs that its code at the release and now declares', () => {
    const before = rBrick('prices, window = 20L');
    expect(apiChange({ language: 'r', before, after: rBrick('prices, window = 20L').replace('  prices', '  rev(prices)') })).toBe('same');
    expect(apiChange({ language: 'r', before, after: rBrick('prices, window = 30L') })).toBe('compatible');
    expect(apiChange({ language: 'r', before, after: rBrick('prices', "#' @param prices timeseries(numeric) The prices\n") })).toBe('breaking');
    expect(apiChange({ language: 'r', before, after: null })).toBe('breaking');
  });

  it("names the brick whose code can't be read", () => {
    expect(() => apiChanges({ 'rlib/fit': { language: 'r', before: rBrick('prices, window = 20L'), after: 'fit <- function(x) x\n' } })).toThrow(/^rlib\/fit: .*handle/);
  });
});

describe('the command', () => {
  it('reads the bricks on stdin and writes their changes', () => {
    const bricks = { 'alpha/fit': { before: FIT, after: null }, 'alpha/mean': { before: FIT, after: FIT } };
    const script = fileURLToPath(new URL('../build/release-api.ts', import.meta.url));
    const output = execFileSync(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', script], {
      input: JSON.stringify(bricks),
      encoding: 'utf8',
    });
    expect(JSON.parse(output)).toEqual(apiChanges(bricks));
    expect(JSON.parse(output)).toEqual({ 'alpha/fit': 'breaking', 'alpha/mean': 'same' });
  });
});

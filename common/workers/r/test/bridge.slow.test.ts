import { fromJson, type JsonValue, toJson } from '@bufbuild/protobuf';
import {
  ComputeTmpFnRequestSchema,
  ExtractTmpFnMetadataRequestSchema,
  FunctionMetadataSchema,
  FunctionResponseSchema,
} from '@microquant/contracts/shared/faasd';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BrickImportError, BridgeError, Interrupted, InvalidSyntax, type RBridge } from '../src/bridge.ts';
import { type NodeWebR, startRBridge } from '../src/node.ts';
import { describeBrick } from '../src/roxygen.ts';

// The bridge in webR, in this process, from what npm run test:slow fetches. The encoder vectors
// run against it too, in common/conformance (test/r-bridge-target.slow.test.ts).

let webR: NodeWebR;
let bridge: RBridge;

beforeAll(async () => {
  ({ webR, bridge } = await startRBridge());
}, 60_000);

afterAll(() => webR?.close());

const metadata = async (code: string) =>
  toJson(FunctionMetadataSchema, await bridge.extractTmpFnMetadata(fromJson(ExtractTmpFnMetadataRequestSchema, { code })));

interface Call {
  envVars?: { name: string; value: string; secure?: boolean }[];
  withStdouterr?: boolean;
}

const compute = async (code: string, inputs: Record<string, JsonValue> = {}, call: Call = {}) => {
  const request = fromJson(ComputeTmpFnRequestSchema, {
    code,
    functionName: 'test.brick',
    inputs: { items: Object.entries(inputs).map(([name, value]) => ({ name, value })) },
    envVars: call.envVars ?? [],
    withStdouterr: call.withStdouterr ?? false,
  });
  return toJson(FunctionResponseSchema, await bridge.computeTmpFn(request)) as {
    outputs?: { items?: { name?: string; value?: JsonValue }[] };
    error?: { code: string; message: string; details: Record<string, string> };
    logs?: { type?: string; message: string; timestamp: string }[];
  };
};

/** The brick's one output. */
const output = async (code: string, inputs: Record<string, JsonValue> = {}) => {
  const response = await compute(code, inputs);
  expect(response.error).toBeUndefined();
  expect(response.outputs?.items).toHaveLength(1);
  return response.outputs!.items![0].value;
};

describe('describing a brick', () => {
  it('reads its inputs, output and doc from its roxygen tags', async () => {
    const code = [
      "#' Scales prices",
      "#'",
      "#' Multiplies each price by a factor.",
      "#' @param prices data.frame(numeric, index = POSIXct) The prices",
      "#' @param factor numeric How much",
      "#' @param symbols vector(character) Which",
      "#' @return series(numeric, index = c(POSIXct, character))",
      'handle <- function(prices, factor = 2, symbols) prices',
    ].join('\n');
    expect(await metadata(code)).toEqual({
      inputs: [
        { name: 'prices', spec: { dataType: { dataframe: { rowsIndex: ['TIMESTAMP'], arrays: ['FLOAT'] } } } },
        { name: 'factor', spec: { dataType: { scalar: 'FLOAT' }, defaultValue: { scalar: { float: 2 } } } },
        { name: 'symbols', spec: { dataType: { series: { values: 'STRING', container: 'LIST' } } } },
      ],
      outputs: [{ dataType: { series: { index: ['TIMESTAMP', 'STRING'], values: 'FLOAT' } } }],
      doc: 'Scales prices\n\nMultiplies each price by a factor.',
    });
  });

  it("adds @title's, @description's and @details' text to its doc, as the app's build reads it", async () => {
    const code = [
      "#' @title Scales prices",
      "#' @description Multiplies each price",
      "#'   by a factor.",
      "#' @param prices data.frame The prices",
      "#' @details",
      "#' The factor may be negative.",
      "#' @return data.frame",
      'handle <- function(prices) prices',
    ].join('\n');
    const doc = 'Scales prices\n\nMultiplies each price\n  by a factor.\n\nThe factor may be negative.';
    expect(await metadata(code)).toMatchObject({ doc, inputs: [{ name: 'prices', spec: { dataType: { dataframe: {} } } }] });
    expect(describeBrick(code).doc).toBe(doc);
  });

  it("gives each scalar and container type the type system's", async () => {
    const tags: [string, JsonValue][] = [
      ['integer', { scalar: 'INT' }],
      ['character', { scalar: 'STRING' }],
      ['logical', { scalar: 'BOOL' }],
      ['Date', { scalar: 'DATE' }],
      ['POSIXct', { scalar: 'TIMESTAMP' }],
      ['raw', { scalar: 'BYTES' }],
      ['vector', { series: { container: 'LIST' } }],
      ['array(integer)', { series: { values: 'INT', container: 'NDARRAY' } }],
      ['timeseries(numeric)', { series: { index: ['TIMESTAMP', 'STRING', 'STRING'], values: 'FLOAT', container: 'TIMESERIES' } }],
      ['data.frame', { dataframe: {} }],
      ['list(numeric)', { multimap: { values: 'FLOAT' } }],
      ['orderedmap(character)', { multimap: { values: 'STRING', container: 'ORDEREDMAP' } }],
      ['multimap(integer)', { multimap: { values: 'INT', container: 'MULTIMAP' } }],
      ['pairs(numeric)', { multimap: { values: 'FLOAT', container: 'ORDEREDMULTIMAP' } }],
    ];
    for (const [tag, dataType] of tags) {
      const meta = await metadata(`#' @param x ${tag} An input\n#' @return ${tag}\nhandle <- function(x) x\n`);
      expect(meta, tag).toEqual({ inputs: [{ name: 'x', spec: { dataType } }], outputs: [{ dataType }] });
    }
  });

  it('names outputs from a list in @return', async () => {
    const meta = await metadata("#' @return list(mean = numeric, label = character)\nhandle <- function() list(mean = 1, label = 'a')\n");
    expect(meta.outputs).toEqual([{ name: 'mean', dataType: { scalar: 'FLOAT' } }, { name: 'label', dataType: { scalar: 'STRING' } }]);
  });

  it("leaves an untagged input's type unknown, unless its default gives one", async () => {
    const meta = await metadata("#' @param x the values, with no type\nhandle <- function(x, n = 3L, label = 'a', missing = NULL) x\n");
    expect(meta.inputs).toEqual([
      { name: 'x', spec: {} },
      { name: 'n', spec: { dataType: { scalar: 'INT' }, defaultValue: { scalar: { int: '3' } } } },
      { name: 'label', spec: { dataType: { scalar: 'STRING' }, defaultValue: { scalar: { string: 'a' } } } },
      { name: 'missing', spec: { defaultValue: { none: {} } } },
    ]);
    expect(meta.outputs).toBeUndefined();
  });

  it('describes a default computed from another parameter as None, and leaves one that fails otherwise required', async () => {
    const meta = await metadata(
      "#' @param x vector(numeric)\n#' @param n integer\nhandle <- function(x, n = length(x), width = n %/% 2, d = stop('d is required')) n\n",
    );
    expect(meta.inputs).toEqual([
      { name: 'x', spec: { dataType: { series: { values: 'FLOAT', container: 'LIST' } } } },
      { name: 'n', spec: { dataType: { scalar: 'INT' }, defaultValue: { none: {} } } },
      { name: 'width', spec: { defaultValue: { none: {} } } },
      { name: 'd', spec: {} },
    ]);
  });

  it('reads brick_kind and brick_secrets', async () => {
    const meta = await metadata("brick_kind <- 'link'\nbrick_secrets <- c('API_KEY', 'API_KEY')\nhandle <- function() 1\n");
    expect(meta).toMatchObject({ kind: 'link', secrets: ['API_KEY'] });
    await expect(metadata("brick_kind <- 'other'\nhandle <- function() 1\n")).rejects.toThrow(/brick_kind is "other"/);
  });

  it('reads brick_cache, with "auto" as no cache', async () => {
    expect((await metadata("brick_cache <- 'never'\nhandle <- function() 1\n")).cache).toBe('never');
    expect((await metadata("brick_cache <- 'always'\nhandle <- function() 1\n")).cache).toBe('always');
    expect((await metadata("brick_cache <- 'auto'\nhandle <- function() 1\n")).cache).toBeUndefined();
    await expect(metadata("brick_cache <- 'no'\nhandle <- function() 1\n")).rejects.toThrow(/brick_cache is "no": it should be "never", "always", or left out/);
    await expect(metadata('brick_cache <- FALSE\nhandle <- function() 1\n')).rejects.toThrow(/brick_cache is FALSE/);
  });

  it('refuses code without handle(), and a type it doesn\'t know', async () => {
    await expect(metadata('f <- function() 1\n')).rejects.toThrow(BridgeError);
    await expect(metadata('f <- function() 1\n')).rejects.toThrow("expected entrypoint: 'handle <- function(...)'");
    await expect(metadata("#' @param x vector(complex) An input\nhandle <- function(x) x\n")).rejects.toThrow(/complex/);
  });

  it('names the parameter whose tag or default it refuses', async () => {
    const refused = (tags: string, formals: string) => metadata(`${tags}\nhandle <- function(${formals}) 1\n`);
    await expect(refused("#' @param n vector(foo)", 'x = 1, n')).rejects.toThrow(
      "@param n: the type vector(foo) names foo, which isn't a scalar type",
    );
    await expect(refused("#' @param n integer", "x = 1, n = 'a'")).rejects.toThrow(
      "parameter n: the default can't be sent: type STRING instead of expected type INT",
    );
    await expect(refused("#' @param n integer", 'x = 1, n = 1:3')).rejects.toThrow(/^parameter n: the default can't be sent: /);
    await expect(refused('', 'x = 1, f = mean')).rejects.toThrow("parameter f: the default can't be sent: can't encode a function");
  });
});

// A 2 x 2 ndarray of times, in C order, with its last one missing
const NDARRAY_OF_TIMES: JsonValue = {
  series: {
    index: { dimensions: [{ size: 2 }, { size: 2 }] },
    values: {
      timestamps: { items: ['2024-01-01T00:00:00Z', '2024-01-02T00:00:00Z', '2024-01-03T00:00:00Z', '1970-01-01T00:00:00Z'] },
      masked: { 3: 'NULL' },
    },
  },
};

describe('decoding', () => {
  // Each brick says whether it got what R's own expression gives
  const cases: [string, string, JsonValue, string][] = [
    ['a float', 'numeric', { scalar: { float: 1.5 } }, '1.5'],
    ['an int', 'integer', { scalar: { int: '-7' } }, '-7L'],
    ['a string', 'character', { scalar: { string: 'héllo' } }, '"héllo"'],
    ['a bool', 'logical', { scalar: { bool: true } }, 'TRUE'],
    ['a date', 'Date', { scalar: { timestamp: '2024-01-02T00:00:00Z' } }, 'as.Date("2024-01-02")'],
    ['a time', 'POSIXct', { scalar: { timestamp: '2024-01-02T03:04:05.5Z' } }, 'as.POSIXct("2024-01-02 03:04:05.5", tz = "UTC")'],
    ['none', 'numeric', { none: {} }, 'NULL'],
    ['floats, with a missing one and NaN', 'vector(numeric)',
      { series: { values: { doubles: { items: [1.5, 0, 'NaN'] }, masked: { 1: 'NULL' } } } }, 'c(1.5, NA, NaN)'],
    ['ints', 'vector(integer)', { series: { values: { ints: { items: ['1', '0'] }, masked: { 1: 'NULL' } } } }, 'c(1L, NA)'],
    ['ints outside R\'s integers as integer64', 'vector(integer)',
      { series: { values: { ints: { items: ['1', '9223372036854775807', '0'] }, masked: { 2: 'NULL' } } } },
      'bit64::as.integer64(c("1", "9223372036854775807", NA))'],
    ['int64\'s smallest, which is integer64\'s NA, as a double', 'integer', { scalar: { int: '-9223372036854775808' } }, '-2^63'],
    ['a time with nanoseconds as a nanotime', 'POSIXct', { scalar: { timestamp: '2024-01-02T03:04:05.123456789Z' } },
      'nanotime::as.nanotime("2024-01-02T03:04:05.123456789+00:00")'],
    ['a time to the microsecond as a POSIXct', 'datetime64', { scalar: { timestamp: '2024-01-02T03:04:05.250Z' } },
      '.POSIXct(1704164645.25, tz = "UTC")'],
    ['a DATETIME with nanoseconds as a POSIXct', 'datetime', { scalar: { timestamp: '1970-01-01T00:00:01.000000500Z' } },
      '.POSIXct(1.0000005, tz = "UTC")'],
    ['an int declared numeric as a double', 'numeric', { scalar: { int: '50000' } }, '50000'],
    ['ints declared numeric as doubles, with a missing one', 'vector(numeric)',
      { series: { values: { ints: { items: ['1', '0'] }, masked: { 1: 'NULL' } } } }, 'c(1, NA)'],
    ['ints outside R\'s integers declared numeric as doubles', 'vector(numeric)',
      { series: { values: { ints: { items: ['1', '4294967296'] } } } }, 'c(1, 4294967296)'],
    ['a whole float declared integer as an integer', 'integer', { scalar: { float: 7 } }, '7L'],
    ['whole floats declared integer as integers, with a missing one', 'vector(integer)',
      { series: { values: { floats: { items: [1, 2, 0] }, masked: { 2: 'NULL' } } } }, 'c(1L, 2L, NA)'],
    ['whole floats outside R\'s integers declared integer as integer64', 'vector(integer)',
      { series: { values: { floats: { items: [1, 4294967296] } } } }, 'bit64::as.integer64(c(1, 4294967296))'],
    ['floats declared integer that aren\'t all whole as they are', 'vector(integer)',
      { series: { values: { floats: { items: [1.5, 2] } } } }, 'c(1.5, 2)'],
    ['a table\'s int column declared numeric as doubles', 'data.frame(numeric)',
      {
        dataframe: {
          rowsIndex: { dimensions: [{ size: 2 }] },
          colsIndex: { dimensions: [{ values: { strings: { items: ['x'] } }, size: 1 }] },
          arrays: [{ ints: { items: ['1', '2'] } }],
        },
      },
      'data.frame(x = c(1, 2))'],
    ['a map of ints declared numeric as doubles', 'map(numeric)',
      { multimap: { ints: { items: [{ name: 'a', value: '1' }] } } }, 'list(a = 1)'],
    ['strings', 'vector(character)', { series: { values: { strings: { items: ['a', ''] }, masked: { 1: 'NULL' } } } }, 'c("a", NA)'],
    ['bools', 'vector(logical)', { series: { values: { bools: { items: [true, false] } } } }, 'c(TRUE, FALSE)'],
    ['times in an ndarray as an array of POSIXct, from C order, with a missing one', 'array(POSIXct)', NDARRAY_OF_TIMES,
      '{ x <- .POSIXct(c(1704067200, 1704240000, 1704153600, NA), tz = "UTC"); dim(x) <- c(2L, 2L); x }'],
    ['dates in a 1-d ndarray as an array of Dates', 'array(Date)',
      { series: { index: { dimensions: [{ size: 2 }] }, values: { timestamps: { items: ['2024-01-01T00:00:00Z', '2024-01-02T00:00:00Z'] } } } },
      '{ x <- as.Date(c("2024-01-01", "2024-01-02")); dim(x) <- 2L; x }'],
    ['ints outside R\'s integers in an ndarray as an array of integer64', 'array(integer)',
      { series: { index: { dimensions: [{ size: 2 }, { size: 2 }] }, values: { ints: { items: ['1', '4294967296', '3', '4'] } } } },
      '{ x <- bit64::as.integer64(c("1", "3", "4294967296", "4")); dim(x) <- c(2L, 2L); x }'],
    ['a series with string keys', 'series(numeric)',
      { series: { index: { dimensions: [{ values: { strings: { items: ['a', 'b'] } }, size: 2 }] }, values: { floats: { items: [1, 2] } } } },
      'c(a = 1, b = 2)'],
    ['an empty map as an empty named list', 'map', { multimap: { strings: {} } }, 'setNames(list(), character(0))'],
    ['an empty map of floats as an empty named list', 'map(numeric)', { multimap: { floats: {} } }, 'setNames(list(), character(0))'],
    ['a table', 'data.frame',
      {
        dataframe: {
          rowsIndex: { dimensions: [{ size: 2 }] },
          colsIndex: { dimensions: [{ values: { strings: { items: ['x', 'y'] } }, size: 2 }] },
          arrays: [{ doubles: { items: [1.5, 2.5] } }, { strings: { items: ['u', 'v'] } }],
        },
      },
      'data.frame(x = c(1.5, 2.5), y = c("u", "v"))'],
    ['a table with column levels, its names joined and the levels in its "columns" attribute', 'data.frame',
      {
        dataframe: {
          rowsIndex: { dimensions: [{ size: 1 }] },
          colsIndex: {
            dimensions: [
              { name: 'side', values: { strings: { items: ['p'] } }, size: 1 },
              { values: { strings: { items: ['x', 'y'] } }, size: 2 },
            ],
          },
          arrays: [{ doubles: { items: [1] } }, { doubles: { items: [2] } }],
        },
      },
      '{ df <- data.frame(p.x = 1, p.y = 2); attr(df, "columns") <- list(side = c("p", "p"), level_1 = c("x", "y")); df }'],
    ['files, with a missing one as NULL', 'vector(raw)',
      { series: { values: { bytes: { items: [{ typeRef: 'text/plain', value: 'aGk=' }, {}] }, masked: { 1: 'NULL' } } } },
      'list(structure(as.raw(c(104, 105)), type_ref = "text/plain"), NULL)'],
    ['a table with a column of files as a list column', 'data.frame',
      {
        dataframe: {
          rowsIndex: { dimensions: [{ size: 2 }] },
          colsIndex: { dimensions: [{ values: { strings: { items: ['n', 'b'] } }, size: 2 }] },
          arrays: [{ ints: { items: ['1', '2'] } }, { bytes: { items: [{ typeRef: 'text/plain', value: 'aGk=' }, {}] }, masked: { 1: 'NULL' } }],
        },
      },
      '{ d <- data.frame(n = 1:2); d$b <- list(structure(as.raw(c(104, 105)), type_ref = "text/plain"), NULL); d }'],
    ['a series of files indexed by text as a data.frame with a list column of values', 'series(raw, index = character)',
      {
        series: {
          index: { dimensions: [{ name: 'k', values: { strings: { items: ['a', 'b'] } }, size: 2 }] },
          values: { bytes: { items: [{ typeRef: 't', value: 'aGk=' }, { typeRef: 't', value: 'aGk=' }] } },
        },
      },
      '{ d <- data.frame(k = c("a", "b")); d$value <- rep(list(structure(as.raw(c(104, 105)), type_ref = "t")), 2); attr(d, "index") <- "k"; d }'],
    ['a map', 'map(numeric)',
      { multimap: { floats: { items: [{ name: 'a', value: 1.5 }, { name: 'b', value: 2 }] } } }, 'list(a = 1.5, b = 2)'],
    ["a map whose names repeat, as a Python dict of lists, each name's values in a vector", 'map(integer)',
      { multimap: { ints: { items: [{ name: 'a', value: '1' }, { name: 'a', value: '2' }, { name: 'b', value: '3' }] } } },
      'list(a = 1:2, b = 3L)'],
    ['a list of pairs whose names repeat to a map, none of its values lost', 'map',
      { multimap: { floats: { items: [{ name: 'a', value: 1 }, { name: 'a', value: 2 }] } } }, 'list(a = c(1, 2))'],
    ["a map's dates, one with no value, as the client sends one left empty, as NA", 'map(Date)',
      { multimap: { timestamps: { items: [{ name: 'a', value: '2024-01-02T00:00:00Z' }, { name: 'b' }, { name: 'c', value: '1970-01-01T00:00:00Z' }] } } },
      'list(a = as.Date("2024-01-02"), b = as.Date(NA), c = as.Date("1970-01-01"))'],
    ["a map's times, one with no value, as NA", 'map(POSIXct)',
      { multimap: { timestamps: { items: [{ name: 'a', value: '2024-01-02T00:00:00Z' }, { name: 'b' }] } } },
      'list(a = .POSIXct(1704153600, tz = "UTC"), b = .POSIXct(NA_real_, tz = "UTC"))'],
  ];
  for (const [what, tag, wire, expected] of cases) {
    it(`gives ${what}`, async () => {
      const code = `#' @param x ${tag} The input\nhandle <- function(x) { if (identical(x, ${expected})) "same" else paste(capture.output(str(x)), collapse = "\\n") }\n`;
      expect(await output(code, { x: wire })).toEqual({ scalar: { string: 'same' } });
    });
  }

  it('sends back a table with a column of files as it got it', async () => {
    const table: JsonValue = {
      dataframe: {
        rowsIndex: { dimensions: [{ size: 2 }] },
        colsIndex: { dimensions: [{ values: { strings: { items: ['n', 'b'] } }, size: 2 }] },
        arrays: [{ ints: { items: ['1', '2'] } }, { bytes: { items: [{ typeRef: 'text/plain', value: 'aGk=' }, {}] }, masked: { 1: 'NULL' } }],
      },
    };
    expect(await output("#' @param x data.frame\nhandle <- function(x) x\n", { x: table })).toEqual(table);
  });

  it('sends back an ndarray of times as it got it', async () => {
    const code = "#' @param x array(POSIXct)\n#' @return array(POSIXct)\nhandle <- function(x) x\n";
    expect(await output(code, { x: NDARRAY_OF_TIMES })).toEqual(NDARRAY_OF_TIMES);
  });

  it('leaves out a None for a parameter with a default, so that R evaluates the default', async () => {
    const code = "#' @param x vector(numeric)\n#' @param n integer\nhandle <- function(x, n = length(x), label = NULL) paste(n, is.null(label))\n";
    const x = { series: { values: { floats: { items: [1, 2, 3] } } } };
    expect(await output(code, { x, n: { none: {} }, label: { none: {} } })).toEqual({ scalar: { string: '3 TRUE' } });
    expect(await output(code, { x, n: { scalar: { int: '5' } } })).toEqual({ scalar: { string: '5 TRUE' } });
    expect(await output('handle <- function(x) is.null(x)\n', { x: { none: {} } })).toEqual({ scalar: { bool: true } });
  });

  it('gives an input with no tag the scalar type its default gives, which describes it', async () => {
    const code = 'handle <- function(start = as.Date("2024-01-01"), factor = 2) paste(class(start), typeof(factor))\n';
    const inputs = { start: { scalar: { timestamp: '2024-03-01T00:00:00Z' } }, factor: { scalar: { int: '3' } } };
    expect(await output(code, inputs)).toEqual({ scalar: { string: 'Date double' } });
  });

  it("gives a value with no declared type R's own", async () => {
    expect(await output('handle <- function(x) class(x)[[1]]\n', { x: { scalar: { timestamp: '2024-01-02T00:00:00Z' } } }))
      .toEqual({ scalar: { string: 'POSIXct' } });
  });
});

describe('encoding', () => {
  const cases: [string, string, string, JsonValue][] = [
    ['a float', 'numeric', '0.5', { scalar: { float: 0.5 } }],
    ['an int', 'integer', '3L', { scalar: { int: '3' } }],
    ['a whole double declared int', 'integer', '3', { scalar: { int: '3' } }],
    ['a string', 'character', '"x"', { scalar: { string: 'x' } }],
    ['a factor as a string', 'character', 'factor("lvl")', { scalar: { string: 'lvl' } }],
    ['a bool', 'logical', 'FALSE', { scalar: { bool: false } }],
    ['a date', 'Date', 'as.Date("1969-12-31")', { scalar: { timestamp: '1969-12-31T00:00:00Z' } }],
    ['a time', 'POSIXct', 'as.POSIXct("2024-01-02 03:04:05.25", tz = "UTC")', { scalar: { timestamp: '2024-01-02T03:04:05.250Z' } }],
    ['an integer64', 'integer', 'bit64::as.integer64("9223372036854775807")', { scalar: { int: '9223372036854775807' } }],
    ['integer64s with NA', 'vector(integer)', 'bit64::as.integer64(c("-9223372036854775807", NA))',
      { series: { values: { ints: { items: ['-9223372036854775807', '0'] }, masked: { 1: 'NULL' } } } }],
    ['an integer64 declared numeric as a float', 'numeric', 'bit64::as.integer64(3L)', { scalar: { float: 3 } }],
    ['a nanotime to the nanosecond', 'POSIXct', 'nanotime::as.nanotime("1969-12-31T23:59:59.999999999+00:00")',
      { scalar: { timestamp: '1969-12-31T23:59:59.999999999Z' } }],
    ['nanotimes with NA', 'vector(POSIXct)', 'c(nanotime::as.nanotime("2024-01-02T03:04:05.000000001+00:00"), nanotime::nanotime(NA_character_))',
      { series: { values: { timestamps: { items: ['2024-01-02T03:04:05.000000001Z', '1970-01-01T00:00:00Z'] }, masked: { 1: 'NULL' } } } }],
    ['NULL as none', 'numeric', 'NULL', { none: {} }],
    ['NA as none', 'numeric', 'NA_real_', { none: {} }],
    ['bytes', 'raw', 'structure(as.raw(c(104, 105)), type_ref = "text/plain")', { scalar: { bytes: { typeRef: 'text/plain', value: 'aGk=' } } }],
    ['doubles with NA', 'vector(numeric)', 'c(0.1, NA)', { series: { values: { doubles: { items: [0.1, 'NaN'] }, masked: { 1: 'NULL' } } } }],
    ['factors as strings', 'vector(character)', 'factor(c("b", "a", NA))',
      { series: { values: { strings: { items: ['b', 'a', ''] }, masked: { 2: 'NULL' } } } }],
    ['a named vector as a series', 'series(integer)', 'c(a = 1L, b = 2L)',
      { series: { index: { dimensions: [{ values: { strings: { items: ['a', 'b'] } }, size: 2 }] }, values: { ints: { items: ['1', '2'] } } } }],
    ['a table() as a series indexed by its labels', 'series(integer)', 'table(c("a", "b", "a"))',
      { series: { index: { dimensions: [{ values: { strings: { items: ['a', 'b'] } }, size: 2 }] }, values: { ints: { items: ['2', '1'] } } } }],
    ['a table() of a named factor, its level named', 'series(integer)', 'table(g = c("y", "x", "y"))',
      { series: { index: { dimensions: [{ name: 'g', values: { strings: { items: ['x', 'y'] } }, size: 2 }] }, values: { ints: { items: ['1', '2'] } } } }],
    ['a tapply() as a series indexed by its groups', 'series(numeric)', 'tapply(c(1, 2, 3), c("a", "b", "a"), sum)',
      { series: { index: { dimensions: [{ values: { strings: { items: ['a', 'b'] } }, size: 2 }] }, values: { floats: { items: [4, 2] } } } }],
    ['a 1-d array without dimnames with a range index', 'series(integer)', 'array(1:2)',
      { series: { index: { dimensions: [{ size: 2 }] }, values: { ints: { items: ['1', '2'] } } } }],
    ['a matrix in row-major order', 'array(integer)', 'matrix(1:6, nrow = 2)',
      { series: { index: { dimensions: [{ size: 2 }, { size: 3 }] }, values: { ints: { items: ['1', '3', '5', '2', '4', '6'] } } } }],
    ['a table', 'data.frame', 'data.frame(x = 1:2, when = as.Date(c("2024-01-02", "2024-01-03")))',
      {
        dataframe: {
          rowsIndex: { dimensions: [{ size: 2 }] },
          colsIndex: { dimensions: [{ values: { strings: { items: ['x', 'when'] } }, size: 2 }] },
          arrays: [{ ints: { items: ['1', '2'] } }, { timestamps: { items: ['2024-01-02T00:00:00Z', '2024-01-03T00:00:00Z'] } }],
        },
      }],
    ['a table with column levels, from its "columns" attribute', 'data.frame',
      '{ df <- data.frame(p.x = 1, p.y = 2, q.x = 3); attr(df, "columns") <- list(side = c("p", "p", "q"), level_1 = c("x", "y", "x")); df }',
      {
        dataframe: {
          rowsIndex: { dimensions: [{ size: 1 }] },
          colsIndex: {
            dimensions: [
              { name: 'side', values: { strings: { items: ['p', 'q'] } }, size: 2 },
              { values: { strings: { items: ['x', 'y'] } }, size: 2 },
            ],
          },
          arrays: [{ floats: { items: [1] } }, { floats: { items: [2] } }, { floats: { items: [3] } }, { floats: { items: ['NaN'] } }],
        },
      }],
    ['a table with column levels out of their product\'s order, in that order', 'data.frame',
      '{ df <- data.frame(a.sum = 3, a.mean = 1.5, b.mean = 4.5, b.sum = 9); attr(df, "columns") <- list(level_0 = c("a", "a", "b", "b"), level_1 = c("sum", "mean", "mean", "sum")); df }',
      {
        dataframe: {
          rowsIndex: { dimensions: [{ size: 1 }] },
          colsIndex: {
            dimensions: [
              { values: { strings: { items: ['a', 'b'] } }, size: 2 },
              { values: { strings: { items: ['sum', 'mean'] } }, size: 2 },
            ],
          },
          arrays: [{ floats: { items: [3] } }, { floats: { items: [1.5] } }, { floats: { items: [9] } }, { floats: { items: [4.5] } }],
        },
      }],
    ['a table with column levels that lack a combination, filled with NaN', 'data.frame',
      '{ df <- data.frame(a.sum = 3, b.mean = 4.5); attr(df, "columns") <- list(level_0 = c("a", "b"), level_1 = c("sum", "mean")); df }',
      {
        dataframe: {
          rowsIndex: { dimensions: [{ size: 1 }] },
          colsIndex: {
            dimensions: [
              { values: { strings: { items: ['a', 'b'] } }, size: 2 },
              { values: { strings: { items: ['sum', 'mean'] } }, size: 2 },
            ],
          },
          arrays: [{ floats: { items: [3] } }, { floats: { items: ['NaN'] } }, { floats: { items: ['NaN'] } }, { floats: { items: [4.5] } }],
        },
      }],
    ['a table by its names, where its "columns" attribute no longer fits them', 'data.frame',
      '{ df <- data.frame(p.x = 1); attr(df, "columns") <- list(level_0 = c("p", "p"), level_1 = c("x", "y")); df }',
      {
        dataframe: {
          rowsIndex: { dimensions: [{ size: 1 }] },
          colsIndex: { dimensions: [{ values: { strings: { items: ['p.x'] } }, size: 1 }] },
          arrays: [{ floats: { items: [1] } }],
        },
      }],
    ['a table indexed by two columns, its rows in the order of their product', 'data.frame',
      '{ df <- data.frame(k = c("a", "a", "b", "b"), t = c("y", "x", "x", "y"), v = c(1, 2, 3, 4)); attr(df, "index") <- c("k", "t"); df }',
      {
        dataframe: {
          rowsIndex: {
            dimensions: [
              { name: 'k', values: { strings: { items: ['a', 'b'] } }, size: 2 },
              { name: 't', values: { strings: { items: ['y', 'x'] } }, size: 2 },
            ],
          },
          colsIndex: { dimensions: [{ values: { strings: { items: ['v'] } }, size: 1 }] },
          arrays: [{ floats: { items: [1, 2, 4, 3] } }],
        },
      }],
    ['a table indexed by two columns that lacks a combination, filled with missing values', 'data.frame',
      '{ df <- data.frame(date = c("d1", "d1", "d2"), ticker = c("A", "M", "A"), close = c(1.5, 2.5, 3.5), n = 1:3, up = c(TRUE, FALSE, TRUE), note = c("p", "q", "r")); attr(df, "index") <- c("date", "ticker"); df }',
      {
        dataframe: {
          rowsIndex: {
            dimensions: [
              { name: 'date', values: { strings: { items: ['d1', 'd2'] } }, size: 2 },
              { name: 'ticker', values: { strings: { items: ['A', 'M'] } }, size: 2 },
            ],
          },
          colsIndex: { dimensions: [{ values: { strings: { items: ['close', 'n', 'up', 'note'] } }, size: 4 }] },
          arrays: [
            { floats: { items: [1.5, 2.5, 3.5, 'NaN'] } },
            { ints: { items: ['1', '2', '3', '0'] }, masked: { 3: 'NULL' } },
            { bools: { items: [true, false, true, false] }, masked: { 3: 'NULL' } },
            { strings: { items: ['p', 'q', 'r', ''] }, masked: { 3: 'NULL' } },
          ],
        },
      }],
    ['a table with no rows, each column by its own type', 'data.frame',
      '{ df <- data.frame(a = 1:2, b = c("w", "x"), f = c(0.5, 1), d = as.Date("2024-01-01") + 0:1, l = c(TRUE, FALSE)); df[df$a > 100, ] }',
      {
        dataframe: {
          rowsIndex: { dimensions: [{}] },
          colsIndex: { dimensions: [{ values: { strings: { items: ['a', 'b', 'f', 'd', 'l'] } }, size: 5 }] },
          arrays: [{ ints: {} }, { strings: {} }, { floats: {} }, { timestamps: {} }, { bools: {} }],
        },
      }],
    ['a table with no rows and no type for a column, as strings', 'data.frame', 'data.frame(a = integer(), note = I(list()))',
      {
        dataframe: {
          rowsIndex: { dimensions: [{}] },
          colsIndex: { dimensions: [{ values: { strings: { items: ['a', 'note'] } }, size: 2 }] },
          arrays: [{ ints: {} }, { strings: {} }],
        },
      }],
    ['an all-NA column as strings, every one masked', 'data.frame', 'data.frame(a = 1:2, note = NA)',
      {
        dataframe: {
          rowsIndex: { dimensions: [{ size: 2 }] },
          colsIndex: { dimensions: [{ values: { strings: { items: ['a', 'note'] } }, size: 2 }] },
          arrays: [{ ints: { items: ['1', '2'] } }, { strings: { items: ['', ''] }, masked: { 0: 'NULL', 1: 'NULL' } }],
        },
      }],
    ['an all-NA column as its declared type', 'data.frame(integer, numeric)', 'data.frame(a = 1:2, b = NA)',
      {
        dataframe: {
          rowsIndex: { dimensions: [{ size: 2 }] },
          colsIndex: { dimensions: [{ values: { strings: { items: ['a', 'b'] } }, size: 2 }] },
          arrays: [{ ints: { items: ['1', '2'] } }, { floats: { items: ['NaN', 'NaN'] }, masked: { 0: 'NULL', 1: 'NULL' } }],
        },
      }],
    ['a difftime column as its numbers, in its units', 'data.frame',
      '{ d <- data.frame(start = as.Date(c("2024-01-01", "2024-01-05")), end = as.Date(c("2024-01-05", "2024-01-06"))); d$days <- d$end - d$start; d }',
      {
        dataframe: {
          rowsIndex: { dimensions: [{ size: 2 }] },
          colsIndex: { dimensions: [{ values: { strings: { items: ['start', 'end', 'days'] } }, size: 3 }] },
          arrays: [
            { timestamps: { items: ['2024-01-01T00:00:00Z', '2024-01-05T00:00:00Z'] } },
            { timestamps: { items: ['2024-01-05T00:00:00Z', '2024-01-06T00:00:00Z'] } },
            { floats: { items: [4, 1] } },
          ],
        },
      }],
    ['the diff() of dates as its days', 'vector(numeric)', 'diff(as.Date(c("2024-01-01", "2024-01-05", "2024-01-06")))',
      { series: { values: { floats: { items: [4, 1] } } } }],
    ['a difftime as its number, in its units', 'numeric', 'as.difftime(90, units = "mins")', { scalar: { float: 90 } }],
    ['an I() column as its numbers', 'data.frame', 'data.frame(v = I(c(1.5, NA)))',
      {
        dataframe: {
          rowsIndex: { dimensions: [{ size: 2 }] },
          colsIndex: { dimensions: [{ values: { strings: { items: ['v'] } }, size: 1 }] },
          arrays: [{ floats: { items: [1.5, 'NaN'] }, masked: { 1: 'NULL' } }],
        },
      }],
    ['NAs as missing strings', 'vector', 'c(NA, NA)', { series: { values: { strings: { items: ['', ''] }, masked: { 0: 'NULL', 1: 'NULL' } } } }],
    ['a list of NULL and NA as missing strings', 'vector', 'list(NULL, NA)',
      { series: { values: { strings: { items: ['', ''] }, masked: { 0: 'NULL', 1: 'NULL' } } } }],
    ['an empty integer vector as ints', 'vector(integer)', 'integer()', { series: { values: { ints: {} } } }],
    ['a named list as a map', 'map', 'list(a = 1.5, b = 2)', { multimap: { floats: { items: [{ name: 'a', value: 1.5 }, { name: 'b', value: 2 }] } } }],
    ['a named list of vectors as a multimap', 'multimap(integer)', 'list(a = 1:2, b = 3L)',
      { multimap: { ints: { items: [{ name: 'a', value: '1' }, { name: 'a', value: '2' }, { name: 'b', value: '3' }] } } }],
    ['an empty list as an empty map of the values declared', 'map(numeric)', 'list()', { multimap: { floats: {} } }],
    ['an empty named list as an empty map of strings', 'map', 'setNames(list(), character(0))', { multimap: { strings: {} } }],
    ['a POSIXlt in a named list as its time', 'map(POSIXct)', 'list(when = as.POSIXlt("2024-01-01 10:00:00", tz = "UTC"))',
      { multimap: { timestamps: { items: [{ name: 'when', value: '2024-01-01T10:00:00Z' }] } } }],
    ["a named list's NA date with no value, which reads back as missing, not 1970-01-01", 'map(Date)',
      'list(a = as.Date("2024-01-02"), b = as.Date(NA))',
      { multimap: { timestamps: { items: [{ name: 'a', value: '2024-01-02T00:00:00Z' }, { name: 'b' }] } } }],
    ["a named list's NA time with no value", 'multimap(POSIXct)', 'list(a = .POSIXct(c(1704153600, NA), tz = "UTC"))',
      { multimap: { timestamps: { items: [{ name: 'a', value: '2024-01-02T00:00:00Z' }, { name: 'a' }] } } }],
    ['a list of POSIXlts and NULL as times', 'vector(POSIXct)', 'list(as.POSIXlt("2024-01-01", tz = "UTC"), NULL)',
      { series: { values: { timestamps: { items: ['2024-01-01T00:00:00Z', '1970-01-01T00:00:00Z'] }, masked: { 1: 'NULL' } } } }],
    ['a named list of integers and doubles as floats, as Python sends a dict of ints and floats', 'map(numeric)', 'list(n = 3L, mean = 2.5)',
      { multimap: { floats: { items: [{ name: 'n', value: 3 }, { name: 'mean', value: 2.5 }] } } }],
    ['an undeclared named list of a double and an integer as floats', 'map', 'list(mean = 2.5, n = 3L)',
      { multimap: { floats: { items: [{ name: 'mean', value: 2.5 }, { name: 'n', value: 3 }] } } }],
    ['a list of integers, doubles and NA as floats', 'vector(numeric)', 'list(1L, 2.5, NA)',
      { series: { values: { floats: { items: [1, 2.5, 'NaN'] }, masked: { 2: 'NULL' } } } }],
    ['a named list of integers and integer64s as exact ints', 'map(integer)', 'list(a = 1L, b = bit64::as.integer64("9007199254740993"))',
      { multimap: { ints: { items: [{ name: 'a', value: '1' }, { name: 'b', value: '9007199254740993' }] } } }],
  ];
  for (const [what, tag, value, wire] of cases) {
    it(`sends ${what}`, async () => {
      expect(await output(`#' @return ${tag}\nhandle <- function() ${value}\n`)).toEqual(wire);
    });
  }

  it('indexes a filtered or sorted table by its row numbers, as ints, and a table with names of its rows by those', async () => {
    const rows = async (code: string) => {
      const value = (await output(`handle <- function() ${code}\n`)) as { dataframe: { rowsIndex: JsonValue } };
      return value.dataframe.rowsIndex;
    };
    const ints = (items: string[]) => ({ dimensions: [{ values: { ints: { items } }, size: items.length }] });
    expect(await rows('subset(data.frame(v = 1:5), v > 3)')).toEqual(ints(['4', '5']));
    expect(await rows('na.omit(data.frame(v = c(1, NA, 3)))')).toEqual(ints(['1', '3']));
    expect(await rows('{ d <- data.frame(v = c(3, 1, 2)); d[order(d$v), , drop = FALSE] }')).toEqual(ints(['2', '3', '1']));
    expect(await rows('data.frame(v = 1:2, row.names = c("a", "b"))'))
      .toEqual({ dimensions: [{ values: { strings: { items: ['a', 'b'] } }, size: 2 }] });
    expect(await rows('data.frame(v = 1:2)')).toEqual({ dimensions: [{ size: 2 }] });
  });

  it("spreads a table's matrix and data.frame columns into a column each, named as data.frame() names them", async () => {
    const table = async (code: string) => {
      const value = (await output(`#' @return data.frame\nhandle <- function() ${code}\n`)) as {
        dataframe: { colsIndex: { dimensions: { values: { strings: { items: string[] } } }[] }; arrays: JsonValue[] };
      };
      return { columns: value.dataframe.colsIndex.dimensions[0].values.strings.items, arrays: value.dataframe.arrays };
    };
    // aggregate() gives a matrix column for a function that returns several numbers
    expect(await table('aggregate(v ~ g, data.frame(g = c("a", "a", "b"), v = c(1, 3, 5)), function(x) c(lo = min(x), hi = max(x)))')).toEqual({
      columns: ['g', 'v.lo', 'v.hi'],
      arrays: [{ strings: { items: ['a', 'b'] } }, { floats: { items: [1, 5] } }, { floats: { items: [3, 5] } }],
    });
    expect(await table('{ d <- data.frame(g = c("a", "b")); d$m <- matrix(1:4, 2); d$inner <- data.frame(p = c(0.5, 1.5), q = c("u", "v")); d }')).toEqual({
      columns: ['g', 'm.1', 'm.2', 'inner.p', 'inner.q'],
      arrays: [
        { strings: { items: ['a', 'b'] } },
        { ints: { items: ['1', '2'] } },
        { ints: { items: ['3', '4'] } },
        { floats: { items: [0.5, 1.5] } },
        { strings: { items: ['u', 'v'] } },
      ],
    });
    // scale() gives a matrix of one column
    expect(await table('{ d <- data.frame(a = c(1, 2, 3)); d$z <- scale(d$a); d }')).toEqual({
      columns: ['a', 'z'],
      arrays: [{ floats: { items: [1, 2, 3] } }, { floats: { items: [-1, 0, 1] } }],
    });
  });

  it("sends a series whose values column is a matrix or a data.frame of one column as that column, and refuses one of several", async () => {
    const values = async (code: string) => {
      const value = (await output(`#' @return series(numeric)\nhandle <- function() ${code}\n`)) as { series: { values: JsonValue } };
      return value.series.values;
    };
    // scale() gives a matrix of one column
    expect(await values('{ d <- data.frame(g = c("a", "b", "c")); d$z <- scale(c(1, 2, 3)); d }')).toEqual({ floats: { items: [-1, 0, 1] } });
    expect(await values('{ d <- data.frame(g = c("a", "b")); d$v <- data.frame(p = c(1, 2)); d }')).toEqual({ floats: { items: [1, 2] } });
    // with an index of two levels, the values are aligned to the product of the levels' values
    expect(await values('{ d <- data.frame(g = c("a", "b"), h = c("x", "y")); d$v <- matrix(c(1, 2), 2); d }'))
      .toEqual({ floats: { items: [1, 'NaN', 'NaN', 2] } });
    // aggregate() gives a matrix column for a function that returns several numbers, one value too many for each label
    const several = "#' @return series(numeric)\nhandle <- function() aggregate(v ~ g, data.frame(g = c('a', 'a', 'b'), v = c(1, 3, 5)), range)\n";
    await expect(compute(several)).rejects.toThrow(/one column of values, and its column v holds 2/);
    const nested = "#' @return series(numeric)\nhandle <- function() { d <- data.frame(g = c('a', 'b'), h = c('x', 'y')); d$v <- data.frame(p = 1:2, q = 3:4); d }\n";
    await expect(compute(nested)).rejects.toThrow(/one column of values, and its column v holds 2/);
  });

  it("counts a table's spread columns against the columns its type declares", async () => {
    const code = "#' @return data.frame(character, numeric, numeric)\nhandle <- function() aggregate(v ~ g, data.frame(g = c('a', 'b'), v = c(1, 2)), range)\n";
    const value = (await output(code)) as { dataframe: { arrays: JsonValue[] } };
    expect(value.dataframe.arrays).toHaveLength(3);
  });

  it("refuses a map whose text or logicals hold NA, which would arrive as '' or FALSE", async () => {
    const refused = /a map of (text|logical) values with NA among them, which only a map of numbers or dates can hold/;
    await expect(compute("#' @return map(character)\nhandle <- function() c(a = 'x', b = NA)\n")).rejects.toThrow(refused);
    await expect(compute("#' @return map(character)\nhandle <- function() factor(c(a = 'x', b = NA))\n")).rejects.toThrow(refused);
    await expect(compute("#' @return map(logical)\nhandle <- function() list(a = TRUE, b = NA)\n")).rejects.toThrow(refused);
    // a number's NaN, and a date with no value, stand for it
    expect(await output("#' @return map(numeric)\nhandle <- function() c(a = 1.5, b = NA)\n"))
      .toEqual({ multimap: { floats: { items: [{ name: 'a', value: 1.5 }, { name: 'b', value: 'NaN' }] } } });
  });

  it('refuses a map whose integers hold NA, which would arrive as 0', async () => {
    await expect(compute("#' @return multimap(integer)\nhandle <- function() list(a = c(1L, NA))\n"))
      .rejects.toThrow('a map of integer values with NA among them, which only a map of numbers or dates can hold');
  });

  it('refuses a table whose columns repeat a combination of their levels', async () => {
    const code = "#' @return data.frame\nhandle <- function() { df <- data.frame(x = 1, y = 2); attr(df, 'columns') <- list(c('a', 'a'), c('s', 's')); df }\n";
    await expect(compute(code)).rejects.toThrow(/columns repeat a combination of their levels/);
  });

  it('refuses a table whose rows repeat a combination of its index', async () => {
    const code = "#' @return data.frame\nhandle <- function() { df <- data.frame(k = c('a', 'a'), t = c('x', 'x'), v = 1:2); attr(df, 'index') <- c('k', 't'); df }\n";
    await expect(compute(code)).rejects.toThrow(/repeat a combination of its index k, t/);
  });

  it('refuses a value of another type than declared', async () => {
    await expect(compute("#' @return integer\nhandle <- function() 'x'\n")).rejects.toThrow(BridgeError);
  });

  it("sends an undeclared POSIXlt, as strptime() gives it, as a scalar time, as it sends a POSIXct", async () => {
    expect(await output('handle <- function() strptime("2024-03-01 12:30", "%Y-%m-%d %H:%M", tz = "UTC")\n'))
      .toEqual({ scalar: { timestamp: '2024-03-01T12:30:00Z' } });
    expect(await output('handle <- function() as.POSIXlt(c("2024-03-01", NA), tz = "UTC")\n'))
      .toEqual({ series: { values: { timestamps: { items: ['2024-03-01T00:00:00Z', '1970-01-01T00:00:00Z'] }, masked: { 1: 'NULL' } } } });
  });

  it('sends an undeclared named POSIXlt as one series indexed by its names, as it sends a named POSIXct', async () => {
    const series = {
      series: {
        index: { dimensions: [{ values: { strings: { items: ['open', 'close'] } }, size: 2 }] },
        values: { timestamps: { items: ['2024-01-02T09:30:00Z', '2024-01-02T16:00:00Z'] } },
      },
    };
    const times = 'c(open = "2024-01-02 09:30", close = "2024-01-02 16:00")';
    expect(await output(`handle <- function() strptime(${times}, "%Y-%m-%d %H:%M", tz = "UTC")\n`)).toEqual(series);
    expect(await output(`handle <- function() as.POSIXct(${times}, tz = "UTC")\n`)).toEqual(series);
  });

  it('gives a named list its names as outputs, where @return names them', async () => {
    const response = await compute("#' @return list(n = integer, label = character)\nhandle <- function() list(n = 2L, label = 'a')\n");
    expect(response.outputs?.items).toEqual([
      { name: 'n', value: { scalar: { int: '2' } } },
      { name: 'label', value: { scalar: { string: 'a' } } },
    ]);
  });

  it("encodes R's own type where nothing is declared", async () => {
    expect(await output('handle <- function() c(1L, 2L)\n')).toEqual({ series: { values: { ints: { items: ['1', '2'] } } } });
    expect(await output('handle <- function() xtabs(~ g, data.frame(g = c("a", "b", "b")))\n')).toEqual({
      series: { index: { dimensions: [{ name: 'g', values: { strings: { items: ['a', 'b'] } }, size: 2 }] }, values: { ints: { items: ['1', '2'] } } },
    });
    expect(await output('handle <- function() c(NA, NA)\n'))
      .toEqual({ series: { values: { strings: { items: ['', ''] }, masked: { 0: 'NULL', 1: 'NULL' } } } });
    expect(await output('handle <- function() { df <- data.frame(a = 1:4, b = c("w", "x", "y", "z")); df[df$a > 100, ] }\n'))
      .toEqual({
        dataframe: {
          rowsIndex: { dimensions: [{}] },
          colsIndex: { dimensions: [{ values: { strings: { items: ['a', 'b'] } }, size: 2 }] },
          arrays: [{ ints: {} }, { strings: {} }],
        },
      });
    expect(await output('handle <- function() bit64::as.integer64(c("1", "2"))\n')).toEqual({ series: { values: { ints: { items: ['1', '2'] } } } });
    expect(await output('handle <- function() nanotime::as.nanotime("2024-01-02T03:04:05.123456789+00:00")\n'))
      .toEqual({ scalar: { timestamp: '2024-01-02T03:04:05.123456789Z' } });
  });
});

describe('an index level named like a column', () => {
  // A table indexed by a column it keeps, as pandas' set_index("k", drop=False) gives it
  const table: JsonValue = {
    dataframe: {
      rowsIndex: { dimensions: [{ name: 'k', values: { strings: { items: ['a', 'b'] } }, size: 2 }] },
      colsIndex: { dimensions: [{ values: { strings: { items: ['k', 'v'] } }, size: 2 }] },
      arrays: [{ strings: { items: ['a', 'b'] } }, { floats: { items: [1, 2] } }],
    },
  };
  // Counts indexed by a level named "value", as value_counts() of a column named "value" gives them
  const counts: JsonValue = {
    series: {
      index: { dimensions: [{ name: 'value', values: { strings: { items: ['a', 'b'] } }, size: 2 }] },
      values: { ints: { items: ['2', '1'] } },
    },
  };

  it('gives back the column that has the name of the rows\' index', async () => {
    expect(await output('handle <- function(x) x\n', { x: table })).toEqual(table);
    expect(await output("#' @param x data.frame\n#' @return data.frame\nhandle <- function(x) x\n", { x: table })).toEqual(table);
    expect(await output('handle <- function(x) paste(names(x), collapse = ",")\n', { x: table })).toEqual({ scalar: { string: 'k,k,v' } });
  });

  it('keeps the labels of a series whose index is named "value" apart from its values', async () => {
    const code = "#' @param x series(integer, index = character)\n#' @return series(integer, index = character)\nhandle <- function(x) x\n";
    expect(await output(code, { x: counts })).toEqual(counts);
    const seen = 'handle <- function(x) identical(list(x[[1]], x[[2]]), list(c("a", "b"), c(2L, 1L)))\n';
    expect(await output(seen, { x: counts })).toEqual({ scalar: { bool: true } });
  });

  it("gives the levels of an index with no values their positions from 0, as pandas' MultiIndex has them", async () => {
    const array: JsonValue = {
      series: { index: { dimensions: [{ size: 2 }, { size: 3 }] }, values: { floats: { items: [1, 2, 3, 4, 5, 6] } } },
    };
    const code = 'handle <- function(x) identical(x$level_0, c(0L, 0L, 0L, 1L, 1L, 1L)) && identical(x$level_1, c(0L, 1L, 2L, 0L, 1L, 2L))\n';
    expect(await output(code, { x: array })).toEqual({ scalar: { bool: true } });
  });
});

describe('running a brick', () => {
  it('passes its inputs by name, and its defaults', async () => {
    const code = "#' @param x numeric\n#' @param k numeric\nhandle <- function(x, k = 10) x * k\n";
    expect(await output(code, { x: { scalar: { float: 1.5 } } })).toEqual({ scalar: { float: 15 } });
  });

  it("gives an R error as the node's, with R's stack", async () => {
    const code = 'handle <- function(x) {\n  y <- helper(x)\n  y\n}\nhelper <- function(z) {\n  stop("boom ", z)\n}\n';
    const response = await compute(code, { x: { scalar: { int: '3' } } });
    expect(response.outputs).toBeUndefined();
    expect(response.logs).toBeUndefined();
    expect(response.error).toEqual({
      code: '2',
      message: 'Error in helper(x): boom 3 (line 2 in test.brick)',
      details: {
        stacktrace: [
          'Traceback (most recent call last):',
          '  File "/test/brick.R", Line 2, in handle',
          '    y <- helper(x)',
          '  File "/test/brick.R", Line 6, in helper',
          '    stop("boom ", z)',
          'Error in helper(x): boom 3',
          '',
        ].join('\n'),
        error_on_line: '2',
      },
    });
  });

  it('cuts a long error message, and keeps the logs with the error when asked', async () => {
    const response = await compute(`handle <- function() {\n  cat("before\\n")\n  stop(strrep("x", 400))\n}\n`, {}, { withStdouterr: true });
    expect(response.error?.message).toMatch(/^Error in handle\(\): x+\.\.\. \(line 3 in test\.brick\)$/);
    expect(response.error!.message.length).toBe(300 + ' (line 3 in test.brick)'.length);
    expect(response.logs?.map((l) => l.message)).toEqual(['before']);
  });

  it('logs print, cat, message and warning in order, as stdout and stderr', async () => {
    const code = 'handle <- function() {\n  print(1:2)\n  message("a message")\n  cat("one\\ntwo\\n")\n  warning("careful")\n  1\n}\n';
    const response = await compute(code);
    expect(response.logs?.map(({ type, message }) => [type ?? 'STDOUT', message])).toEqual([
      ['STDOUT', '[1] 1 2'],
      ['STDERR', 'a message'],
      ['STDOUT', 'one'],
      ['STDOUT', 'two'],
      ['STDERR', 'Warning in handle(): careful'],
    ]);
    expect(response.logs?.every((l) => /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(l.timestamp))).toBe(true);
  });

  it('logs what the brick writes to stderr() as stderr, and keeps blank lines', async () => {
    const code = 'handle <- function() {\n  cat("a\\n\\n   \\nb\\n")\n  cat("to stderr\\n", file = stderr())\n  write("written", stderr())\n  message("a message")\n  1\n}\n';
    const response = await compute(code);
    // JSON leaves out an empty message
    expect(response.logs?.map(({ type, message }) => [type ?? 'STDOUT', message ?? ''])).toEqual([
      ['STDOUT', 'a'],
      ['STDOUT', ''],
      ['STDOUT', '   '],
      ['STDOUT', 'b'],
      ['STDERR', 'to stderr'],
      ['STDERR', 'written'],
      ['STDERR', 'a message'],
    ]);
    // the message sink is back as it was: the next call's stderr() is its own
    const next = await compute('handle <- function() {\n  cat("next\\n", file = stderr())\n  1\n}\n');
    expect(next.logs?.map(({ type, message }) => [type ?? 'STDOUT', message])).toEqual([['STDERR', 'next']]);
  });

  it("sets the call's env vars, masks its secrets, and puts back what was there", async () => {
    const code = 'handle <- function() {\n  key <- Sys.getenv("API_KEY")\n  cat(sprintf("key: %s\\n", key))\n  stop("bad key ", key, " in ", URLencode(key, reserved = TRUE))\n}\n';
    const call = { envVars: [{ name: 'API_KEY', value: 'se cret', secure: true }, { name: 'REGION', value: 'eu' }], withStdouterr: true };
    const response = await compute(code, {}, call);
    expect(response.error?.message).toBe('Error in handle(): bad key *** in *** (line 4 in test.brick)');
    expect(response.error?.details.stacktrace).not.toContain('cret');
    expect(response.logs?.map((l) => l.message)).toEqual(['key: ***']);
    expect(await output('handle <- function() unname(Sys.getenv(c("API_KEY", "REGION")))\n')).toEqual({ series: { values: { strings: { items: ['', ''] } } } });
  });

  it('masks each line of a multi-line secret, and the secret as print() escapes it', async () => {
    const key = '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0B\n-----END PRIVATE KEY-----\n';
    const code = 'handle <- function() {\n  key <- Sys.getenv("API_KEY")\n  cat(key)\n  print(key)\n  cat("ab\\ncd\\n")\n  1\n}\n';
    const response = await compute(code, {}, { envVars: [{ name: 'API_KEY', value: key, secure: true }, { name: 'SHORT', value: 'ab\ncd', secure: true }], withStdouterr: true });
    expect(response.logs?.map((l) => l.message)).toEqual(['***', '***', '***', '[1] "***"', 'ab', 'cd']);
  });

  it('logs what a terminal shows of a redrawn line, such as a progress bar\'s', async () => {
    const code = 'handle <- function() {\n  pb <- txtProgressBar(min = 0, max = 3, style = 3)\n  for (i in 1:3) setTxtProgressBar(pb, i)\n  close(pb)\n  cat("a\\r\\nx\\ry\\n")\n  message("m\\rn\\nk")\n  1\n}\n';
    const response = await compute(code);
    expect(response.logs?.map(({ type, message }) => [type ?? 'STDOUT', message])).toEqual([
      ['STDOUT', `  |${'='.repeat(70)}| 100%`],
      ['STDOUT', 'a'],
      ['STDOUT', 'y'],
      ['STDERR', 'n\nk'],
    ]);
  });

  it('puts back every env var a brick sets, so that its time zone and the rest leave with it', async () => {
    // the host sets UTC when it starts
    await webR.evalRString('{ Sys.setenv(TZ = "UTC"); "" }');
    expect(await output('handle <- function() { Sys.setenv(TZ = "America/New_York", MQ_LEFT = "x"); Sys.unsetenv("HOME"); 1 }\n'))
      .toEqual({ scalar: { float: 1 } });
    const next = 'handle <- function() unname(c(Sys.getenv("TZ"), Sys.getenv("MQ_LEFT", unset = "unset"), nzchar(Sys.getenv("HOME")), format(as.POSIXct("2024-01-01 12:00"), "%H:%M %Z")))\n';
    expect(await output(next)).toEqual({ series: { values: { strings: { items: ['UTC', 'unset', 'TRUE', '12:00 UTC'] } } } });
  });

  it("puts back every env var a brick's top level sets as it's described, which compute would otherwise keep", async () => {
    await webR.evalRString('{ Sys.setenv(TZ = "UTC"); "" }');
    await metadata('Sys.setenv(TZ = "America/New_York", MQ_LEFT = "x")\nSys.unsetenv("HOME")\nhandle <- function() 1\n');
    const next = 'handle <- function() unname(c(Sys.getenv("TZ"), Sys.getenv("MQ_LEFT", unset = "unset"), nzchar(Sys.getenv("HOME")), format(as.POSIXct("2024-01-01 12:00"), "%H:%M %Z")))\n';
    expect(await output(next)).toEqual({ series: { values: { strings: { items: ['UTC', 'unset', 'TRUE', '12:00 UTC'] } } } });
  });

  it('puts back the working directory a brick moves away from, where the data files are, and after a describe', async () => {
    const start = await webR.evalRString('{ dir.create("data", showWarnings = FALSE); writeLines("a,b", "data/x.csv"); dir.create("/tmp/elsewhere", showWarnings = FALSE); getwd() }');
    const reader = 'handle <- function() readLines("data/x.csv")\n';
    expect(await output('handle <- function() { setwd("/tmp/elsewhere"); 1 }\n')).toEqual({ scalar: { float: 1 } });
    expect(await output(reader)).toEqual({ scalar: { string: 'a,b' } });
    expect(await output('setwd("/tmp/elsewhere")\nhandle <- function() 1\n')).toEqual({ scalar: { float: 1 } });
    expect(await output(reader)).toEqual({ scalar: { string: 'a,b' } });
    await metadata('setwd("/tmp/elsewhere")\nhandle <- function() 1\n');
    expect(await webR.evalRString('getwd()')).toBe(start);
    // a folder removed since stays left, and the next brick still runs
    await webR.evalRString('{ dir.create("/tmp/gone", showWarnings = FALSE); setwd("/tmp/gone"); "" }');
    expect(await output('handle <- function() { setwd("/"); unlink("/tmp/gone", recursive = TRUE); 1 }\n')).toEqual({ scalar: { float: 1 } });
    expect(await output('handle <- function() 2\n')).toEqual({ scalar: { float: 2 } });
    await webR.evalRString(`{ setwd(${JSON.stringify(start)}); "" }`);
  });

  describe("with text that isn't UTF-8, as a Latin-1 file read without its encoding gives", () => {
    // "José" in Latin-1, whose é is the byte 0xE9
    const jose = 'rawToChar(as.raw(c(0x4a, 0x6f, 0x73, 0xe9)))';
    const latin1Csv = 'f <- tempfile()\n  writeBin(as.raw(c(0x6e, 0x61, 0x6d, 0x65, 0x0a, 0x4a, 0x6f, 0x73, 0xe9, 0x0a)), f)\n';

    it('logs it with its bytes as <e9>', async () => {
      const code = `handle <- function() {\n  x <- ${jose}\n  cat(x, "\\n")\n  message(x)\n  warning(x)\n  1L\n}\n`;
      const response = await compute(code);
      expect(response.outputs?.items).toEqual([{ value: { scalar: { int: '1' } } }]);
      expect(response.logs?.map(({ type, message }) => [type ?? 'STDOUT', message])).toEqual([
        ['STDOUT', 'Jos<e9> '],
        ['STDERR', 'Jos<e9>'],
        ['STDERR', 'Warning in handle(): Jos<e9>'],
      ]);
    });

    it("fails a brick that stops with it as the brick's error", async () => {
      // R cuts a message at its first byte that isn't UTF-8 before the bridge sees it
      const response = await compute(`handle <- function() {\n  stop(${jose})\n}\n`);
      expect(response.error?.message).toBe('Error in handle(): Jos (line 2 in test.brick)');
    });

    it('refuses a result that holds it, with a hint, and runs the next brick', async () => {
      const hint = /^the result has text that isn't UTF-8, "Jos<e9>": .*fileEncoding = "latin1"/;
      await expect(compute(`handle <- function() ${jose}\n`)).rejects.toThrow(hint);
      await expect(compute(`handle <- function() {\n  ${latin1Csv}  df <- read.csv(f)\n  print(head(df))\n  df\n}\n`)).rejects.toThrow(BridgeError);
      await expect(compute(`handle <- function() {\n  x <- c(1, 2)\n  names(x) <- c("a", ${jose})\n  x\n}\n`)).rejects.toThrow(hint);
      const read = await output(`handle <- function() {\n  ${latin1Csv}  read.csv(f, fileEncoding = "latin1")\n}\n`);
      expect(read).toMatchObject({ dataframe: { arrays: [{ strings: { items: ['José'] } }] } });
    });
  });

  it('fails a brick whose code fails to load as an import error', async () => {
    await expect(compute('stop("no")\nhandle <- function() 1\n')).rejects.toThrow(BrickImportError);
    await expect(compute('helper <- function() 1\n')).rejects.toThrow(BrickImportError);
  });

  it('stops a brick that webR interrupts, and runs the next one', async () => {
    const running = compute('handle <- function() {\n  cat("before\\n")\n  repeat {}\n}\n');
    await new Promise((resolve) => setTimeout(resolve, 300));
    webR.interrupt();
    await expect(running).rejects.toThrow(Interrupted);
    const next = await compute('handle <- function() { cat("after\\n"); 2L }\n');
    expect(next.outputs?.items).toEqual([{ value: { scalar: { int: '2' } } }]);
    // the interrupted brick's log went with it, and its sink too
    expect(next.logs?.map((l) => l.message)).toEqual(['after']);
  });

  // R takes an interrupt where it next checks for one, which can be in the code that puts back what
  // the brick changed as its call ends. There, made slow, the test interrupts it.
  describe('when webR interrupts the call as it puts back what the brick changed', () => {
    const slowed = async (name: string, where: string, code: string) => {
      const fn = JSON.stringify(name);
      // the function, slow once the brick sets the option mq.slow
      await webR.evalRString(`{
        local({
          real <- get(${fn}, envir = ${where})
          assign(${fn}, function(...) {
            if (isTRUE(getOption("mq.slow"))) {
              options(mq.slow = NULL)
              # R code that runs for a second, in which R takes the interrupt
              start <- proc.time()[[3]]
              while (proc.time()[[3]] - start < 1) NULL
            }
            real(...)
          }, envir = ${where})
        })
        ""
      }`);
      try {
        const running = compute(code).catch((err: unknown) => err);
        await new Promise((resolve) => setTimeout(resolve, 500));
        webR.interrupt();
        expect(await running).toBeInstanceOf(Interrupted);
      } finally {
        const put = where === 'globalenv()' ? `rm(list = ${fn}, envir = globalenv())` : `assign(${fn}, environment(get(${fn}, envir = ${where}))$real, envir = ${where})`;
        await webR.evalRString(`{ ${put}; "" }`);
      }
    };
    const state = 'handle <- function() unname(c(Sys.getenv("TZ"), basename(getwd()), sink.number(), sink.number(type = "message"), nrow(showConnections())))\n';

    it("puts back the env vars and the working directory", async () => {
      await webR.evalRString('{ Sys.setenv(TZ = "UTC"); dir.create("/tmp/elsewhere", showWarnings = FALSE); "" }');
      const before = await output(state);
      await slowed('env_vars', '.mq_bridge', 'handle <- function() { Sys.setenv(TZ = "Asia/Tokyo"); setwd("/tmp/elsewhere"); options(mq.slow = TRUE); 1 }\n');
      expect(await output(state)).toEqual(before);
    });

    it("closes the log's connections, and puts back the sinks", async () => {
      const before = await output(state);
      // as the log's own code calls it, from R's global environment
      await slowed('sink.number', 'globalenv()', 'handle <- function() { cat("out\\n"); options(mq.slow = TRUE); 1 }\n');
      expect(await output(state)).toEqual(before);
      const next = await compute('handle <- function() {\n  cat("out\\n")\n  message("note")\n  2L\n}\n', {}, { withStdouterr: true });
      expect(next.logs?.map(({ type, message }) => [type ?? 'STDOUT', message])).toEqual([['STDOUT', 'out'], ['STDERR', 'note']]);
    });
  });

  it('runs a brick that leaves sinks open, such as sink(nullfile()), and the next one', async () => {
    const hidden = await compute('handle <- function() {\n  cat("shown\\n")\n  sink(nullfile())\n  cat("hidden\\n")\n  1L\n}\n');
    expect(hidden.outputs?.items).toEqual([{ value: { scalar: { int: '1' } } }]);
    expect(hidden.logs?.map((l) => l.message)).toEqual(['shown']);
    const failing = 'handle <- function() {\n  sink(nullfile())\n  sink(file(nullfile(), open = "w"), type = "message")\n  stop("own error")\n}\n';
    expect((await compute(failing)).error?.message).toBe('Error in handle(): own error (line 4 in test.brick)');
    const next = await compute('handle <- function() {\n  cat("out\\n")\n  message("note")\n  2L\n}\n');
    expect(next.outputs?.items).toEqual([{ value: { scalar: { int: '2' } } }]);
    expect(next.logs?.map(({ type, message }) => [type ?? 'STDOUT', message])).toEqual([
      ['STDOUT', 'out'],
      ['STDERR', 'note'],
    ]);
  });

  it("closes the connections a brick leaves open, so that a later brick's logs don't warn as R closes them", async () => {
    // R's collector would close a connection left open, warning "closing unused connection" in the logs of the
    // brick it runs in
    const connections = 'handle <- function() {\n  invisible(gc())\n  nrow(showConnections(all = TRUE))\n}\n';
    const before = await output(connections);
    const left = await output('handle <- function() {\n  path <- tempfile()\n  con <- file(path, "w")\n  writeLines("written", con)\n  path\n}\n');
    const after = await compute(connections, {}, { withStdouterr: true });
    expect(after.outputs?.items).toEqual([{ value: before }]);
    expect(after.logs).toBeUndefined();
    // closed, it has written its line
    const path = JSON.stringify((left as { scalar: { string: string } }).scalar.string);
    expect(await output(`handle <- function() readLines(${path})\n`)).toEqual({ scalar: { string: 'written' } });
  });
});

describe('checking syntax', () => {
  const check = (code: string) => bridge.validateSyntax(fromJson(ExtractTmpFnMetadataRequestSchema, { code }));

  it('passes code that parses', async () => {
    await expect(check('handle <- function(x) x\n')).resolves.toBeUndefined();
  });

  it('gives the line and column of the first error', async () => {
    const failure = check('handle <- function(x) {\n  x y\n}\n');
    await expect(failure).rejects.toThrow(InvalidSyntax);
    await expect(failure).rejects.toThrow('SyntaxError at line 2, column 5: unexpected symbol');
  });

  // R gives the end of input at column 0 of the line after the last, which the editor can't mark
  it('places an unfinished expression just after its last token', async () => {
    await expect(check('handle <- function(x) {\n  x\n')).rejects.toThrow('SyntaxError at line 2, column 4: unexpected end of input');
    await expect(check('x <- 1 +')).rejects.toThrow('SyntaxError at line 1, column 9: unexpected end of input');
  });

  it('places it on the last line that has code, before comments and blank lines', async () => {
    await expect(check('x <- c(1, # more\n\n  \n# none\n')).rejects.toThrow('SyntaxError at line 1, column 10: unexpected end of input');
    await expect(check('f(\n\tx,\n\n')).rejects.toThrow('SyntaxError at line 2, column 4: unexpected end of input');
  });

  // R's parser counts a tab as reaching the next multiple of 8 columns, the editor as one character
  it('counts a tab before the error as one character', async () => {
    await expect(check('handle <- function(x) {\n\tx y + 1\n}\n')).rejects.toThrow('SyntaxError at line 2, column 4: unexpected symbol');
    await expect(check('handle <- function(x) {\n\t\tx y + 1\n}\n')).rejects.toThrow('SyntaxError at line 2, column 5: unexpected symbol');
    await expect(check('x <- c(1,\t2 3)\n')).rejects.toThrow('SyntaxError at line 1, column 13: unexpected numeric constant');
    await expect(check('v <- "é"\tx y\n')).rejects.toThrow('SyntaxError at line 1, column 10: unexpected symbol');
  });
});

describe('code from an editor', () => {
  it('reads lines that end with \\r\\n, as Monaco may send them', async () => {
    const code = "#' Shouts\r\n#' @param words character The words\r\n#' @return character\r\nhandle <- function(words = \"hi\") toupper(words)\r\n";
    await expect(bridge.validateSyntax(fromJson(ExtractTmpFnMetadataRequestSchema, { code }))).resolves.toBeUndefined();
    expect(await metadata(code)).toMatchObject({ doc: 'Shouts', inputs: [{ name: 'words' }] });
    expect(await output(code, { words: { scalar: { string: 'hello' } } })).toEqual({ scalar: { string: 'HELLO' } });
  });
});

describe('a library', () => {
  const DOUBLE = "#' Doubles\n#' @param x numeric\n#' @return numeric\nhandle <- function(x = 1) twice(x)\n";

  it("attaches its package code, which its bricks' code calls, and again in place of the first", async () => {
    await bridge.attachLibrary({ name: 'demo', sources: [{ path: 'R/twice.R', text: 'twice <- function(x) 2 * x\n' }] });
    expect(await output(DOUBLE, { x: { scalar: { float: 3 } } })).toEqual({ scalar: { float: 6 } });
    await bridge.attachLibrary({ name: 'demo', sources: [{ path: 'R/twice.R', text: 'twice <- function(x) 20 * x\n' }] });
    expect(await output(DOUBLE, { x: { scalar: { float: 3 } } })).toEqual({ scalar: { float: 60 } });
  });

  it('rejects with BrickImportError where a file fails, naming it', async () => {
    await expect(bridge.attachLibrary({ name: 'broken', sources: [{ path: 'R/bad.R', text: 'stop("no")\n' }] })).rejects.toThrow(BrickImportError);
    await expect(bridge.attachLibrary({ name: 'broken', sources: [{ path: 'R/bad.R', text: 'stop("no")\n' }] })).rejects.toThrow(/broken's R\/bad.R failed to load: no/);
  });

  it("is described without R as describe() describes it in R (roxygen.ts)", async () => {
    const codes = [
      DOUBLE,
      [
        "#' Scales prices",
        "#'",
        "#' Multiplies each price by a factor.",
        "#' @param prices data.frame(numeric, index = POSIXct) The prices",
        "#' @param factor numeric How much",
        "#' @return series(numeric, index = POSIXct)",
        'handle <- function(prices, factor = 2) prices * factor',
      ].join('\n'),
      [
        "#' @param window The months",
        "#' @return list(fan = timeseries(numeric), table = data.frame)",
        'handle <- function(window = 12L, name = "co2", log = TRUE, selected = NULL, scale = -1.5) NULL',
        'brick_kind <- "link"',
        'brick_secrets <- c("KEY", "OTHER")',
        'brick_cache <- "never"',
      ].join('\n'),
      'handle <- function(sep = "#", fmt = \'%Y #%U\', # a week\n                   low = -Inf, high = Inf) NULL\n',
      String.raw`handle <- function(name = "caf\u00e9 \U{1F600}", sep = "\t\x41\101", quote = 'it\'s \"\\\`') NULL` + '\n',
    ];
    for (const code of codes) {
      expect(toJson(FunctionMetadataSchema, fromJson(FunctionMetadataSchema, describeBrick(code)))).toEqual(await metadata(code));
    }
  });
});

// A brick's metadata read from its code without R, as the app's build reads a library's
// bricks: its tags' types, its formals' literal defaults, its outputs, doc, kind and secrets, and
// what it can't read. The slow tests compare it with describe() in webR.
import { describe, expect, it } from 'vitest';
import { describeBrick, parseType, splitType, UnreadableBrick } from '../src/roxygen.ts';

const brick = (...lines: string[]) => lines.join('\n');

describe('describeBrick', () => {
  it("reads its inputs' types and defaults, its output and its doc from its roxygen tags", () => {
    const code = brick(
      "#' Scales prices",
      "#'",
      "#' Multiplies each price by a factor.",
      "#' @param prices data.frame(numeric, index = POSIXct) The prices",
      "#' @param factor numeric How much",
      "#' @return series(numeric, index = POSIXct)",
      'handle <- function(prices, factor = 2) {',
      '  prices * factor',
      '}',
    );
    expect(describeBrick(code)).toEqual({
      doc: 'Scales prices\n\nMultiplies each price by a factor.',
      inputs: [
        { name: 'prices', spec: { dataType: { dataframe: { rowsIndex: ['TIMESTAMP'], arrays: ['FLOAT'] } } } },
        { name: 'factor', spec: { dataType: { scalar: 'FLOAT' }, defaultValue: { scalar: { float: 2 } } } },
      ],
      outputs: [{ name: '', dataType: { series: { values: 'FLOAT', index: ['TIMESTAMP'], container: 'SERIES' } } }],
    });
  });

  it("types an untagged input by its default, gives NULL as none, and reads named outputs, the kind and the secrets", () => {
    const code = brick(
      "#' @param window The months",
      "#' @return list(fan = timeseries(numeric), table = data.frame)",
      'handle <- function(window = 12L, name = "co2", log = TRUE, selected = NULL, # a range',
      '                   scale = -1.5) NULL',
      'brick_kind <- "link"',
      'brick_secrets <- c("KEY", "KEY", "OTHER")',
    );
    expect(describeBrick(code)).toEqual({
      inputs: [
        { name: 'window', spec: { dataType: { scalar: 'INT' }, defaultValue: { scalar: { int: '12' } } } },
        { name: 'name', spec: { dataType: { scalar: 'STRING' }, defaultValue: { scalar: { string: 'co2' } } } },
        { name: 'log', spec: { dataType: { scalar: 'BOOL' }, defaultValue: { scalar: { bool: true } } } },
        { name: 'selected', spec: { defaultValue: { none: {} } } },
        { name: 'scale', spec: { dataType: { scalar: 'FLOAT' }, defaultValue: { scalar: { float: -1.5 } } } },
      ],
      outputs: [
        { name: 'fan', dataType: { series: { values: 'FLOAT', index: ['TIMESTAMP', 'STRING', 'STRING'], container: 'TIMESERIES' } } },
        { name: 'table', dataType: { dataframe: {} } },
      ],
      kind: 'link',
      secrets: ['KEY', 'OTHER'],
    });
  });

  it("adds @title's, @description's and @details' text to its doc, a paragraph each, as roxygen reads them", () => {
    const code = brick(
      "#' @title Scales prices",
      "#' @description Multiplies each price",
      "#'   by a factor.",
      "#' @param prices data.frame The prices",
      "#' @details",
      "#' The factor may be negative.",
      "#' @return data.frame",
      'handle <- function(prices) prices',
    );
    expect(describeBrick(code).doc).toBe('Scales prices\n\nMultiplies each price\n  by a factor.\n\nThe factor may be negative.');
    expect(describeBrick(code).inputs).toEqual([{ name: 'prices', spec: { dataType: { dataframe: {} } } }]);
    expect(describeBrick(brick("#' Scales prices", "#'", "#' @description Multiplies each price.", 'handle <- function() 1')).doc)
      .toBe('Scales prices\n\nMultiplies each price.');
  });

  it('reads a # inside a string default as part of the string, and -Inf as a float, as R does', () => {
    const code = brick(
      'handle <- function(sep = "#", fmt = \'%Y #%U\', # a week',
      '                   low = -Inf, high = Inf) NULL',
    );
    expect(describeBrick(code).inputs).toEqual([
      { name: 'sep', spec: { dataType: { scalar: 'STRING' }, defaultValue: { scalar: { string: '#' } } } },
      { name: 'fmt', spec: { dataType: { scalar: 'STRING' }, defaultValue: { scalar: { string: '%Y #%U' } } } },
      { name: 'low', spec: { dataType: { scalar: 'FLOAT' }, defaultValue: { scalar: { float: '-Infinity' } } } },
      { name: 'high', spec: { dataType: { scalar: 'FLOAT' }, defaultValue: { scalar: { float: 'Infinity' } } } },
    ]);
  });

  it("reads a string default's escapes as R's parser reads them", () => {
    const value = (literal: string) => {
      const [input] = describeBrick(`handle <- function(x = ${literal}) x`).inputs as { spec: { defaultValue: { scalar: { string: string } } } }[];
      return input.spec.defaultValue.scalar.string;
    };
    expect(value(String.raw`"caf\u00e9 \u{e9} \U0001F600 \U{1F600}"`)).toBe('café é 😀 😀');
    expect(value(String.raw`"\x41\101\7z\1012\x4g"`)).toBe('AA\x07zA2\x04g');
    expect(value(String.raw`"\a\b\f\n\r\t\v\\\"\'\`\ "`)).toBe('\x07\b\f\n\r\t\v\\"\'` ');
    expect(value(String.raw`'it\'s'`)).toBe("it's");
    expect(value('"a\\\nb"')).toBe('a\nb');
    for (const literal of [String.raw`"\0"`, String.raw`"\q"`, String.raw`"\xe9"`, String.raw`"\x41\u00e9"`, String.raw`"\U110000"`]) {
      expect(() => describeBrick(`handle <- function(x = ${literal}) x`)).toThrow(UnreadableBrick);
    }
  });

  it("throws UnreadableBrick on R it doesn't read: a default that isn't a literal, input_fixtures, no handle()", () => {
    expect(() => describeBrick('handle <- function(x = 2 * pi) x')).toThrow(UnreadableBrick);
    expect(() => describeBrick('handle <- function(x = 2) x\ninput_fixtures <- list(x = 3)')).toThrow(/no input_fixtures/);
    expect(() => describeBrick('main <- function() 1')).toThrow(/expected entrypoint/);
    expect(() => describeBrick("#' @param x integer\nhandle <- function(x = 1.5) x")).toThrow(/isn't whole/);
    expect(() => describeBrick("#' @param x character\nhandle <- function(x = 1) x")).toThrow(/not the STRING its tag declares/);
    expect(() => describeBrick('handle <- function() 1\nbrick_kind <- "logic"')).toThrow(/brick_kind is "logic"/);
    expect(() => describeBrick("#' @param n vector(foo) How many\nhandle <- function(n) n")).toThrow(
      "@param n: the type vector(foo) names foo, which isn't a scalar type",
    );
  });

  it('reads brick_cache, with "auto" as no cache, and refuses any other value', () => {
    expect(describeBrick('handle <- function() 1').cache).toBeUndefined();
    expect(describeBrick('handle <- function() 1\nbrick_cache <- "auto"').cache).toBeUndefined();
    expect(describeBrick('handle <- function() 1\nbrick_cache <- "never"').cache).toBe('never');
    expect(describeBrick("handle <- function() 1\nbrick_cache = 'always' # cached even where caching is off").cache).toBe('always');
    for (const value of ['"no"', 'FALSE', '30', '"Never"']) {
      expect(() => describeBrick(`handle <- function() 1\nbrick_cache <- ${value}`))
        .toThrow(`brick_cache is ${value}: it should be "never", "always", or left out`);
    }
  });
});

describe('parseType and splitType', () => {
  it('read a tag\'s type as types.R does', () => {
    expect(parseType('vector(character)')).toEqual({ series: { values: 'STRING', container: 'LIST' } });
    expect(parseType('data.frame(character, numeric)')).toEqual({ dataframe: { arrays: ['STRING', 'FLOAT'] } });
    expect(parseType('list(numeric)')).toEqual({ multimap: { values: 'FLOAT', container: 'MAP' } });
    expect(() => parseType('tibble')).toThrow(/isn't a type/);
    expect(() => parseType('vector(numeric, character)')).toThrow(/one type of values/);
    expect(splitType('series(numeric, index = POSIXct) The prices')).toEqual({ text: 'series(numeric, index = POSIXct)', rest: 'The prices' });
    expect(splitType('The values')).toBeUndefined();
  });
});

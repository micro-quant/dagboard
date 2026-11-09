// A brick's metadata from its code alone, without R: what R/describe.R's describe() answers,
// read from the roxygen tags above handle() and its formals' defaults, as R/types.R reads them. A
// library's bricks are described this way when the app is built, so the app lists them, and opens
// a sample that uses them, without loading webR. The library's checks compare it with describe()
// in webR for each brick.
//
// It reads less R than describe(), which runs the code, and throws on what it can't read:
// - handle() is assigned at the start of a line, `handle <- function(`, the last such line;
// - a default is a literal: a number, an integer such as 12L, a string, TRUE, FALSE, NULL or an NA,
//   or a negative number;
// - brick_kind, brick_secrets and brick_cache, where a brick sets them, are a string, c() of
//   strings and a string;
// - the brick gives no input_fixtures.

import type { JsonObject } from '@bufbuild/protobuf';

import { encodeDefault, literal } from './roxygen/defaults.ts';
import { parse, UnreadableBrick } from './roxygen/expr.ts';
import { formals, formalsText } from './roxygen/formals.ts';
import { readRoxygen, roxygenBlock } from './roxygen/tags.ts';

export { UnreadableBrick } from './roxygen/expr.ts';
export { parseType, splitType } from './roxygen/types.ts';

/** The kinds brick_kind may name, as describe.R's BRICK_KINDS. */
const BRICK_KINDS = ['link'];

/** What brick_cache may say, as describe.R's BRICK_CACHES. */
const BRICK_CACHES = ['auto', 'never', 'always'];

const ENTRY_POINT = /^handle\s*(?:<-|=)\s*function\s*\(/;

// A top-level assignment of a literal, such as brick_kind <- "link", or undefined
function topLevel(lines: string[], name: string): string | undefined {
  const re = new RegExp(`^${name.replace('.', '\\.')}\\s*(?:<-|=)\\s*(.*)$`);
  let found: string | undefined;
  for (const line of lines) {
    const match = re.exec(line);
    if (match) found = match[1].replace(/#[^\n]*$/, '').trim();
  }
  return found;
}

/**
 * The FunctionMetadata, in protojson, that R/describe.R's describe() gives for an R brick's code: its
 * inputs with their types and defaults, its outputs, its doc, kind, secrets and cache. Throws
 * UnreadableBrick where the code's R is more than this reader reads, and on a type that isn't
 * one, as describe() does.
 */
export function describeBrick(code: string): JsonObject {
  const lines = code.replace(/\r\n?/g, '\n').split('\n');
  let first = lines.length - 1;
  while (first >= 0 && !ENTRY_POINT.test(lines[first])) first--;
  if (first === -1) {
    throw new UnreadableBrick("Code does not contain expected entrypoint: 'handle <- function(...)'");
  }
  if (topLevel(lines, 'input_fixtures') !== undefined) {
    throw new UnreadableBrick("a library brick gives no input_fixtures yet: this reader can't encode them");
  }
  const tags = readRoxygen(roxygenBlock(lines, first));
  const text = lines.slice(first).join('\n');
  const inputs = formals(formalsText(text, ENTRY_POINT.exec(lines[first])![0].length)).filter(({ name }) => name !== '...').map(({ name, defaultText }) => {
    let type = tags.params.get(name);
    const spec: JsonObject = {};
    if (defaultText !== undefined) {
      const value = literal(defaultText);
      spec.defaultValue = encodeDefault(value, type, name);
      if (type === undefined && value.type !== 'NULL' && value.type !== 'NA') type = { scalar: value.type };
    }
    return { name, spec: { ...(type !== undefined && { dataType: type }), ...spec } };
  });
  const metadata: JsonObject = {
    inputs,
    outputs: (tags.returns ?? []).map(([name, dataType]) => ({ name, dataType })),
  };
  if (tags.doc !== '') metadata.doc = tags.doc;
  const kind = topLevel(lines, 'brick_kind');
  if (kind !== undefined) {
    const value = literal(kind);
    if (value.type !== 'STRING' || !BRICK_KINDS.includes(value.value as string)) {
      throw new UnreadableBrick(`brick_kind is ${kind}: it should be "link", for a Link Brick, or left out for a Logic Brick`);
    }
    metadata.kind = value.value;
  }
  const secrets = topLevel(lines, 'brick_secrets');
  if (secrets !== undefined) {
    const e = parse(secrets);
    const names = e.kind === 'string' ? [e.value] : e.kind === 'call' && e.head === 'c' && e.args.every(({ value }) => value.kind === 'string')
      ? e.args.map(({ value }) => (value as { value: string }).value) : undefined;
    if (names === undefined || names.some((secret) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(secret))) {
      throw new UnreadableBrick(`brick_secrets is ${secrets}: it lists the secrets' names, such as c("TWELVEDATA_API_KEY")`);
    }
    if (names.length > 0) metadata.secrets = [...new Set(names)];
  }
  const cache = topLevel(lines, 'brick_cache');
  if (cache !== undefined) {
    const value = literal(cache);
    if (value.type !== 'STRING' || !BRICK_CACHES.includes(value.value as string)) {
      throw new UnreadableBrick(`brick_cache is ${cache}: it should be "never", "always", or left out`);
    }
    if (value.value !== 'auto') metadata.cache = value.value;
  }
  return metadata;
}

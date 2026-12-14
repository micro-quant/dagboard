import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { shownOutput, storedArgs } from '../src/ai-refs.ts';

// What the model reads: every operation's description and schemas, and every instruction section
const ai = new URL('../ai/', import.meta.url);
const files = (folder: string) => readdirSync(new URL(`${folder}/`, ai)).map((f) => ({ f, json: JSON.parse(readFileSync(new URL(`${folder}/${f}`, ai), 'utf8')) }));

// The stored ids' underscore names, which the model never sees
const UNDERSCORE_NAMES = /_root|_private|mq\.dagboard\.Dagboard\//;

const DAGBOARD = {
  dag: {
    nodes: { 1: { function: { functionId: '_root.lib/basics/one' } }, 2: { function: { functionId: '_private/double' } }, 3: { widget: {} } },
    arcs: [{ source: { nodeId: 1 }, target: { nodeId: 2, slotKey: 'x' } }],
  },
  tabs: [{ name: 'Main' }],
};
const SHOWN_DAGBOARD = {
  ...DAGBOARD,
  dag: { ...DAGBOARD.dag, nodes: { 1: { function: { functionId: 'microquant/basics/one' } }, 2: { function: { functionId: 'double' } }, 3: { widget: {} } } },
};

describe('what the model reads', () => {
  it.each(files('operations'))('names no stored id in $f', ({ json }) => {
    expect(JSON.stringify([json.description, json.inputSchema, json.outputSchema])).not.toMatch(UNDERSCORE_NAMES);
  });

  it.each(files('instructions'))('names no stored id in $f', ({ json }) => {
    expect(json.markdown.join('\n')).not.toMatch(UNDERSCORE_NAMES);
  });
});

describe('storedArgs', () => {
  it('reads the refs the model writes as stored ids', () => {
    expect(storedArgs('call_function', { function_id: 'double', inputs_json: '{}' })).toEqual({ function_id: '_private/double', inputs_json: '{}' });
    expect(storedArgs('get_function', { function_id: 'microquant/brickutils/txt.uppercase' })).toEqual({ function_id: '_root.lib/brickutils/txt.uppercase' });
    expect(storedArgs('create_function', { name: 'double', code: '', runtime: 'microquant/pyodide' })).toEqual({ name: 'double', code: '', runtime: '_root.lib/pyodide' });
    expect(storedArgs('probe_url', { url: 'u', runtime: 'acme/_Environment/py313' })).toEqual({ url: 'u', runtime: 'acme._Environment/py313' });
    expect(storedArgs('get_dagboard', { resource_id: 'prices' })).toEqual({ resource_id: 'mq.dagboard.Dagboard/_root/_private/prices' });
    expect(storedArgs('save_dagboard', { resource_id: 'acme/shared/prices', dagboard_json: JSON.stringify(SHOWN_DAGBOARD) })).toEqual({
      resource_id: 'mq.dagboard.Dagboard/acme/shared/prices', dagboard_json: JSON.stringify(DAGBOARD),
    });
  });

  it("reads validate_function_syntax's runtime, a slash and the function's name or nothing", () => {
    expect(storedArgs('validate_function_syntax', { function_id: 'microquant/pyodide/double', code: '' })).toMatchObject({ function_id: '_root.lib/pyodide/double' });
    expect(storedArgs('validate_function_syntax', { function_id: 'microquant/pyodide/', code: '' })).toMatchObject({ function_id: '_root.lib/pyodide/' });
    expect(storedArgs('validate_function_syntax', { function_id: 'test.shared/examples/', code: '' })).toMatchObject({ function_id: 'test.shared/examples/' });
    expect(() => storedArgs('validate_function_syntax', { function_id: 'double', code: '' })).toThrow("function_id: \"double\" isn't a runtime, a slash and the function's name");
  });

  it('keeps the stored ids that older clients write', () => {
    const args = { resource_id: 'mq.dagboard.Dagboard/_root/_private/prices', dagboard_json: JSON.stringify(DAGBOARD) };
    expect(storedArgs('save_dagboard', args)).toEqual(args);
    expect(storedArgs('create_function', { name: 'double', code: '', runtime: '_root.lib/pyodide' })).toMatchObject({ runtime: '_root.lib/pyodide' });
    expect(storedArgs('call_function', { function_id: 'acme.shared/py313/math.sqrt' })).toEqual({ function_id: 'acme.shared/py313/math.sqrt' });
  });

  it('maps the bricks of import_bundle\'s map, keeping what doesn\'t read for the run to refuse', () => {
    const map = [{ file: 'a.py', step: 's', bricks: ['double', 'microquant/basics/one', 'a//b', 3], widgets: ['2'], note: null }, 'odd'];
    expect(storedArgs('import_bundle', { resource_id: 'Sales', map })).toEqual({
      resource_id: 'mq.dagboard.Dagboard/_root/_private/Sales',
      map: [{ ...(map[0] as object), bricks: ['_private/double', '_root.lib/basics/one', 'a//b', 3] }, 'odd'],
    });
  });

  it("says which argument names nothing, and leaves what isn't text or JSON to the run", () => {
    expect(() => storedArgs('get_function', { function_id: 'a//b' })).toThrow('function_id: "a//b" doesn\'t name a brick or a runtime');
    expect(() => storedArgs('get_dagboard', { resource_id: 'acme/shared/q3/prices' })).toThrow('resource_id: "acme/shared/q3/prices" doesn\'t name a dagboard');
    expect(() => storedArgs('create_function', { runtime: 'microquant/brickutils/txt.uppercase' })).toThrow('names a brick, not a runtime environment');
    expect(storedArgs('get_function', { function_id: 3 })).toEqual({ function_id: 3 });
    expect(storedArgs('get_function', { function_id: ' ' })).toEqual({ function_id: ' ' });
    expect(storedArgs('compute_dag', { dagboard_json: '{' })).toEqual({ dagboard_json: '{' });
    // A node's id that names nothing stays for the DAG's validation to report
    const odd = JSON.stringify({ dag: { nodes: { 1: { function: { functionId: 'a//b' } } } } });
    expect(storedArgs('validate_dagboard', { dagboard_json: odd })).toEqual({ dagboard_json: odd });
  });
});

describe('shownOutput', () => {
  const shown = (name: string, output: unknown) => JSON.parse(shownOutput(name, JSON.stringify(output)));

  it('writes the stored ids in outputs as people see them', () => {
    expect(shown('create_function', { status: 'created', function_id: '_private/double' })).toEqual({ status: 'created', function_id: 'double' });
    expect(shown('validate_function_syntax', { status: 'valid', function_id: '_root.lib/pyodide/' })).toEqual({ status: 'valid', function_id: 'microquant/pyodide/' });
    expect(shown('call_function', { functionId: '_private/double', outputs: {} })).toEqual({ functionId: 'double', outputs: {} });
    expect(shown('save_dagboard', { status: 'saved', resource_id: 'mq.dagboard.Dagboard/_root/_private/prices' })).toEqual({ status: 'saved', resource_id: 'prices' });
    expect(shown('import_bundle', { status: 'in_review', resource_id: 'mq.dagboard.Dagboard/_root/_private/Sales' })).toEqual({ status: 'in_review', resource_id: 'Sales' });
    expect(shown('list_dagboards', { dagboards: ['mq.dagboard.Dagboard/_root/_private/prices', 'mq.dagboard.Dagboard/acme/shared/q3'] })).toEqual({
      dagboards: ['prices', 'acme/shared/q3'],
    });
    expect(shown('get_dagboard', DAGBOARD)).toEqual(SHOWN_DAGBOARD);
  });

  it("writes get_dagboard's bricks' code by the refs people see, and keeps the dagboard's fields beside it", () => {
    const withCode = {
      ...DAGBOARD,
      brickCode: { '_root.lib/basics/one': { code: 'def handle():\n    return 1\n' }, '_private/double': { error: 'not found' } },
      brickCodeLeftOut: { bricks: ['acme.shared/py313/math.sqrt', 3], note: 'call get_function' },
    };
    expect(shown('get_dagboard', withCode)).toEqual({
      ...SHOWN_DAGBOARD,
      brickCode: { 'microquant/basics/one': { code: 'def handle():\n    return 1\n' }, double: { error: 'not found' } },
      brickCodeLeftOut: { bricks: ['acme/shared/py313/math.sqrt', 3], note: 'call get_function' },
    });
    // An answer without them is written as before
    const plain = JSON.stringify(DAGBOARD);
    expect(shownOutput('get_dagboard', plain)).toBe(JSON.stringify(SHOWN_DAGBOARD));
  });

  it("gives each function's and environment's runtime as its ref", () => {
    const metadata = { doc: 'Doubles.', org: '_root', runtime: 'old', runtimeEnvId: { org: '_root', bucket: 'lib', name: 'pyodide' } };
    expect(shown('list_functions', { items: { '_private/double': metadata, 'acme._Environment/py313/math.sqrt': { runtimeEnvId: { org: 'acme', bucket: '_Environment', name: 'py313' } } } }))
      .toEqual({
        items: { double: { doc: 'Doubles.', runtime: 'microquant/pyodide' }, 'acme/_Environment/py313/math.sqrt': { runtime: 'acme/_Environment/py313' } },
      });
    expect(shown('get_function', { metadata, code: 'x' })).toEqual({ metadata: { doc: 'Doubles.', runtime: 'microquant/pyodide' }, code: 'x' });
    expect(shown('list_runtime_environments', { items: [{ id: { org: '_root', bucket: 'lib', name: 'pyodide' }, language: 'python' }] })).toEqual({
      items: [{ runtime: 'microquant/pyodide', language: 'python' }],
    });
  });

  it('leaves output that isn\'t a JSON object, and ids that don\'t read, as they are', () => {
    expect(shownOutput('probe_url', 'not json')).toBe('not json');
    expect(shownOutput('list_dagboards', '[1]')).toBe('[1]');
    expect(shown('save_dagboard', { resource_id: 'odd' })).toEqual({ resource_id: 'odd' });
    expect(shown('compute_dag', { results: [{ id: 2 }] })).toEqual({ results: [{ id: 2 }] });
  });

  it('reads back what it writes', () => {
    const output = shown('get_dagboard', DAGBOARD);
    expect(JSON.parse(storedArgs('save_dagboard', { dagboard_json: JSON.stringify(output) }).dagboard_json as string)).toEqual(DAGBOARD);
    const created = shown('create_function', { function_id: '_private/double' });
    expect(storedArgs('get_function', { function_id: created.function_id })).toEqual({ function_id: '_private/double' });
  });
});

describe("a single-user workspace's sources", () => {
  const refs = { sources: ['workspace', 'rates', 'github.com/acme/rates'] };
  const shown = (name: string, output: unknown, context: typeof refs) => JSON.parse(shownOutput(name, JSON.stringify(output), context));
  const PINNED = 'github.com/acme/rates@0123456789abcdef0123456789abcdef01234567/fx.convert';
  const SOURCE_DAGBOARD = { dag: { nodes: { 1: { function: { functionId: 'rates/fx.convert' } }, 2: { function: { functionId: 'github.com/acme/rates/fx.invert' } } } } };

  it("keep their bricks' ids, and a pinned git brick's, as the app keeps them", () => {
    for (const id of ['rates/fx.convert', 'github.com/acme/rates/fx.convert', 'workspace/double', PINNED]) {
      expect(storedArgs('get_function', { function_id: id }, refs)).toEqual({ function_id: id });
    }
    const saved = storedArgs('save_dagboard', { resource_id: 'rates/FX', dagboard_json: JSON.stringify(SOURCE_DAGBOARD) }, refs);
    expect(saved.resource_id).toBe('mq.dagboard.Dagboard/_root/rates/FX');
    expect(JSON.parse(saved.dagboard_json as string)).toEqual(SOURCE_DAGBOARD);
    expect(shown('get_dagboard', SOURCE_DAGBOARD, refs)).toEqual(SOURCE_DAGBOARD);
  });

  it("name a published source's dagboard by its namespace, and read it back", () => {
    const listed = { dagboards: ['mq.dagboard.Dagboard/_root/github.com/acme/rates/FX', 'mq.dagboard.Dagboard/_root/rates/FX', 'mq.dagboard.Dagboard/_root/_private/prices'] };
    const output = shown('list_dagboards', listed, refs);
    expect(output).toEqual({ dagboards: ['github.com/acme/rates/FX', 'rates/FX', 'prices'] });
    expect((output.dagboards as string[]).map((id) => storedArgs('get_dagboard', { resource_id: id }, refs).resource_id)).toEqual(listed.dagboards);
  });

  it('leave the other refs as they read without sources', () => {
    expect(storedArgs('get_function', { function_id: 'double' }, refs)).toEqual({ function_id: '_private/double' });
    expect(storedArgs('get_function', { function_id: 'models/fx.convert' }, refs)).toEqual({ function_id: '_root.models/fx.convert' });
    expect(storedArgs('get_dagboard', { resource_id: 'prices' }, refs)).toEqual({ resource_id: 'mq.dagboard.Dagboard/_root/_private/prices' });
  });
});

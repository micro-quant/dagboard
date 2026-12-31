import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getOperation, instructionSections, mcpOperationNames, mcpOperations, operationNames, operations, probeUrlCode } from '../src/ai.ts';
import {
  inputSchemaProblems,
  maxDescription,
  namePattern,
  outputSchemaProblems,
  type Schema,
} from './schema-rules.ts';

const ai = new URL('../ai/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('index.json', ai), 'utf8'));

/**
 * The parameters of ai-assistant's eight tools, which these operations keep, with get_dagboard's
 * with_code beside them, which an engine that doesn't add the bricks' code ignores.
 */
const assistantTools: Record<string, string[]> = {
  list_runtime_environments: [],
  create_function: ['name', 'code', 'runtime'],
  list_functions: [],
  validate_function_syntax: ['function_id', 'code'],
  list_dagboards: [],
  get_dagboard: ['resource_id', 'with_code'],
  validate_dagboard: ['dagboard_json'],
  save_dagboard: ['resource_id', 'dagboard_json'],
};

describe('operations', () => {
  it("are the files in ai/operations, in the order of ai/index.json, with the MCP endpoint's and the features' own", () => {
    const files = readdirSync(new URL('operations/', ai)).map((f) => f.replace(/\.json$/, ''));
    // An MCP app's operations of a feature are its own, or the feature's, such as start_import
    const featured = Object.values(index.features as Record<string, { operations: string[]; mcp?: { operations: string[] } }>).flatMap((f) => [
      ...new Set([...f.operations, ...(f.mcp?.operations ?? [])]),
    ]);
    expect([...files].sort()).toEqual([...index.operations, ...index.mcp.operations, ...featured].sort());
    expect(operations.map((op) => op.name)).toEqual(index.operations);
    expect([...operationNames]).toEqual(index.operations);
  });

  it("include ai-assistant's eight tools with their parameters, and the new ones", () => {
    for (const [name, parameters] of Object.entries(assistantTools)) {
      expect(Object.keys(getOperation(name)?.inputSchema.properties ?? {}), name).toEqual(parameters);
    }
    expect(operationNames.filter((n) => !(n in assistantTools))).toEqual([
      'get_function',
      'call_function',
      'probe_url',
      'compute_dag',
      'widget_catalog',
    ]);
  });

  it("mark the operations that change the user's work as writes", () => {
    expect(operations.filter((op) => op.writes).map((op) => op.name)).toEqual([
      'create_function',
      'save_dagboard',
    ]);
  });

  it.each(operations.map((op) => [op.name, op] as const))('%s is complete', (name, op) => {
    expect(readFileSync(new URL(`operations/${name}.json`, ai), 'utf8')).toMatch(/\n$/);
    expect(op.name).toMatch(namePattern);
    expect(op.title).not.toBe('');
    expect(op.description).not.toBe('');
    expect(op.description.length).toBeLessThanOrEqual(maxDescription);
    expect(typeof op.writes).toBe('boolean');
    expect(op.implementation).not.toBe('');
    for (const method of op.gatewayMethods) expect(method).toMatch(/^mq\.[a-z_]+\.[A-Za-z]+\/[A-Za-z]+$/);
  });

  it.each(operations.map((op) => [op.name, op] as const))('%s has schemas every engine accepts', (_, op) => {
    expect(inputSchemaProblems(op.inputSchema)).toEqual([]);
    expect(outputSchemaProblems(op.outputSchema)).toEqual([]);
  });

  it('each name a gateway method, widget_catalog the one that reads the org\'s widgets', () => {
    expect(operations.filter((op) => op.gatewayMethods.length === 0).map((op) => op.name)).toEqual([]);
    expect(getOperation('widget_catalog')?.gatewayMethods).toEqual(['mq.object_store.SimpleObjectStore/GetObject']);
  });
});

describe("probe_url's probe", () => {
  it('is a brick of one string input, url, and one string output, the JSON probe_url returns', () => {
    expect(probeUrlCode).toMatch(/^def handle\(url: str\) -> str:$/m);
    expect(probeUrlCode).toMatch(/\n$/);
    expect(getOperation('probe_url')?.gatewayMethods).toEqual(['mq.faasd.FunctionService/ComputeCode']);
  });
});

describe('the schema rules', () => {
  const ok: Schema = {
    type: 'object',
    properties: {
      a: { type: 'string', description: 'a' },
      b: { type: ['array', 'null'], description: 'b', items: { type: 'string' } },
    },
    required: ['a', 'b'],
    additionalProperties: false,
  };

  it('accept a strict schema', () => {
    expect(inputSchemaProblems(ok)).toEqual([]);
  });

  it.each<[string, Schema, RegExp]>([
    ["a root that isn't an object", { type: 'array', items: { type: 'string' } }, /root: must be/],
    ['a root anyOf', { ...ok, anyOf: [] }, /anyOf isn't allowed at the root/],
    ['an open object', { ...ok, additionalProperties: true }, /additionalProperties/],
    ['an optional property', { ...ok, required: ['a'] }, /must be required.*: b/],
    [
      'an unsupported keyword',
      { ...ok, properties: { a: { type: 'string', description: 'a', minLength: 1 } } },
      /doesn't support minLength/,
    ],
    [
      'a property without a description',
      { ...ok, properties: { a: { type: 'string' } }, required: ['a'] },
      /root\.a: needs a description/,
    ],
    [
      'an array without items',
      { ...ok, properties: { a: { type: 'array', description: 'a' } }, required: ['a'] },
      /needs items/,
    ],
    [
      'an unknown type',
      { ...ok, properties: { a: { type: 'text', description: 'a' } }, required: ['a'] },
      /unknown type text/,
    ],
  ])('refuse %s', (_, schema, problem) => {
    expect(inputSchemaProblems(schema).join('\n')).toMatch(problem);
  });

  it('refuse nesting deeper than strict mode allows', () => {
    let schema: Schema = { type: 'string', description: 'leaf' };
    for (let i = 0; i < 6; i++) {
      schema = {
        type: 'object',
        description: 'level',
        properties: { x: schema },
        required: ['x'],
        additionalProperties: false,
      };
    }
    expect(inputSchemaProblems(schema).join('\n')).toMatch(/nested deeper/);
  });

  it("refuse an output schema that isn't an object", () => {
    expect(outputSchemaProblems({ type: 'array' })).toEqual(['root: must be "type": "object"']);
  });
});

describe("the chat's operations that only an MCP endpoint offers", () => {
  const [read, search, createAll, buildAll] = mcpOperations;

  it('are read_instructions, search_functions, create_functions and build_dagboard, in the order of ai/index.json, and stay out of what every chat gets', () => {
    expect(mcpOperations.map((op) => op.name)).toEqual(index.mcp.operations);
    expect([...mcpOperationNames]).toEqual(['read_instructions', 'search_functions', 'create_functions', 'build_dagboard']);
    for (const name of mcpOperationNames) {
      expect(operationNames, name).not.toContain(name);
      expect(getOperation(name), name).toBeUndefined();
    }
  });

  it('leave every chat its operations as they were, with list_functions taking no query', () => {
    expect(index.operations).toEqual([
      'list_runtime_environments', 'create_function', 'list_functions', 'validate_function_syntax', 'list_dagboards', 'get_dagboard',
      'validate_dagboard', 'save_dagboard', 'get_function', 'call_function', 'probe_url', 'compute_dag', 'widget_catalog',
    ]);
    expect(operations.map((op) => op.name)).toEqual(index.operations);
    expect(getOperation('list_functions')!.inputSchema).toEqual({ type: 'object', properties: {}, required: [], additionalProperties: false });
  });

  it('have search_functions complete, with schemas every engine accepts, writing nothing and calling ListFunctions alone', () => {
    expect(readFileSync(new URL('operations/search_functions.json', ai), 'utf8')).toMatch(/\n$/);
    expect(search!.name).toBe('search_functions');
    expect(search!.title).not.toBe('');
    expect(search!.description.length).toBeLessThanOrEqual(maxDescription);
    expect(search!.description).toContain('list_functions');
    expect(search!.implementation).not.toBe('');
    expect(search!.writes).toBe(false);
    expect(search!.gatewayMethods).toEqual(['mq.faasd.FunctionService/ListFunctions']);
    expect(inputSchemaProblems(search!.inputSchema)).toEqual([]);
    expect(Object.keys(search!.inputSchema.properties as Schema)).toEqual(['query']);
    expect(outputSchemaProblems(search!.outputSchema)).toEqual([]);
  });

  it("have create_functions complete, with schemas every engine accepts, a write of create_function's bricks, up to 6 in one call", () => {
    expect(readFileSync(new URL('operations/create_functions.json', ai), 'utf8')).toMatch(/\n$/);
    expect(createAll!.name).toBe('create_functions');
    expect(createAll!.title).toBe('Create bricks');
    expect(createAll!.description.length).toBeLessThanOrEqual(maxDescription);
    expect(createAll!.description).toMatch(/up to 6 Python bricks in one call/);
    expect(createAll!.description).toMatch(/give a long brick a create_function call of its own/);
    expect(createAll!.implementation).not.toBe('');
    expect(createAll!.writes).toBe(true);
    // It saves each brick as create_function does, and calls nothing else
    const create = getOperation('create_function')!;
    expect(createAll!.gatewayMethods).toEqual(create.gatewayMethods);
    expect(inputSchemaProblems(createAll!.inputSchema)).toEqual([]);
    expect(outputSchemaProblems(createAll!.outputSchema)).toEqual([]);
    const { bricks } = createAll!.inputSchema.properties as Record<string, Schema>;
    const brick = bricks!.items as Schema;
    expect(Object.keys(brick.properties as Schema)).toEqual(Object.keys(create.inputSchema.properties as Schema));
    expect(brick.required).toEqual(create.inputSchema.required);
    expect(Object.keys(createAll!.outputSchema.properties as Schema)).toEqual(['summary', 'results']);
  });

  it("have build_dagboard complete, a write of create_function's bricks and save_dagboard's dagboard, up to 12 bricks in one call", () => {
    expect(readFileSync(new URL('operations/build_dagboard.json', ai), 'utf8')).toMatch(/\n$/);
    expect(buildAll!.name).toBe('build_dagboard');
    expect(buildAll!.title).toBe('Build a dagboard');
    expect(buildAll!.description.length).toBeLessThanOrEqual(maxDescription);
    expect(buildAll!.description).toMatch(/up to 12 Python bricks/);
    expect(buildAll!.description).toMatch(/in place of create_function, compute_dag and save_dagboard/);
    expect(buildAll!.description).toMatch(/On a fix, send only the bricks that changed/);
    expect(buildAll!.implementation).not.toBe('');
    expect(buildAll!.writes).toBe(true);
    // It calls what create_function, compute_dag and save_dagboard call
    for (const name of ['create_function', 'compute_dag', 'save_dagboard']) {
      for (const method of getOperation(name)!.gatewayMethods) expect(buildAll!.gatewayMethods, name).toContain(method);
    }
    // Its dagboard is an open object, the dagboard's JSON, which only an MCP client reads: the rest is as strict as every engine's
    const { dagboard, ...strict } = buildAll!.inputSchema.properties as Record<string, Schema>;
    expect(dagboard).toEqual({ type: ['object', 'null'], description: expect.stringContaining('mq.dagboard.Dagboard as a JSON object') });
    expect(inputSchemaProblems({ ...buildAll!.inputSchema, properties: strict, required: ['resource_id', 'bricks', 'detail'] })).toEqual([]);
    expect(buildAll!.inputSchema.required).toEqual(['resource_id', 'bricks', 'dagboard', 'detail']);
    // A build that computes and saves answers in short, unless detail asks for the full answer
    expect(strict.detail!.type).toEqual(['boolean', 'null']);
    expect(buildAll!.description).toMatch(/the answer is short: .*detail true gives compute_dag's full results/);
    expect(outputSchemaProblems(buildAll!.outputSchema)).toEqual([]);
    const brick = strict.bricks!.items as Schema;
    expect(Object.keys(brick.properties as Schema)).toEqual(Object.keys(getOperation('create_function')!.inputSchema.properties as Schema));
    expect((brick.properties as Record<string, Schema>).runtime!.type).toEqual(['string', 'null']);
    expect(Object.keys(buildAll!.outputSchema.properties as Schema)).toEqual(['failures', 'summary', 'bricks', 'nodes', 'unshown', 'saved', 'resource_id', 'draft', 'review']);
  });

  it('have read_instructions complete, with schemas every engine accepts, writing nothing and calling no gateway method', () => {
    expect(readFileSync(new URL('operations/read_instructions.json', ai), 'utf8')).toMatch(/\n$/);
    expect(read!.name).toMatch(namePattern);
    expect(read!.title).not.toBe('');
    expect(read!.description.length).toBeLessThanOrEqual(maxDescription);
    expect(read!.implementation).not.toBe('');
    expect(read!.writes).toBe(false);
    expect(read!.gatewayMethods).toEqual([]);
    expect(inputSchemaProblems(read!.inputSchema)).toEqual([]);
    expect(outputSchemaProblems(read!.outputSchema)).toEqual([]);
  });

  it("have read_instructions name each section it gives in its description, but the one every chat starts with", () => {
    const { sections } = read!.inputSchema.properties as Record<string, Schema>;
    const ids = (sections!.items as Schema).enum as string[];
    expect(ids).not.toContain(instructionSections[0]!.id);
    for (const id of ids) expect(sections!.description, id).toContain(id);
  });
});

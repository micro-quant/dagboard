// The one_file_build variant: build_from_module, which it adds, and get_dagboard's as_module. It's
// a prototype that no engine turns on unless it's told to, so it's in none of the app's variants,
// the endpoint's operations and the chat's are as they are without it, and get_dagboard changes
// only where it's on. Its operation and guide keep to the rules every operation's schema does.
import { describe, expect, it } from 'vitest';
import { addedGuide, addedOperations, instructionsMarkdown, operationIn, operations, variants } from '../src/ai.ts';
import { APP_OPERATIONS, APP_VARIANTS, appOperation, BUILD_DAGBOARD, BUILD_FROM_MODULE, ENDPOINT_OPERATIONS, ONE_FILE_BUILD, OPT_IN_OPERATIONS, OPT_IN_VARIANTS } from '../src/mcp-app.ts';
import { inputSchemaProblems, maxDescription, namePattern, outputSchemaProblems, type Schema } from './schema-rules.ts';

const ON = [...APP_VARIANTS, ONE_FILE_BUILD];
const getDagboard = operations.find(({ name }) => name === 'get_dagboard')!;
const properties = (schema: Schema) => schema.properties as Record<string, Schema>;

describe('one_file_build', () => {
  it('is a variant only an endpoint told to turns on, and none of the app\'s', () => {
    expect(variants.map(({ id }) => id)).toContain(ONE_FILE_BUILD);
    expect(OPT_IN_VARIANTS).toEqual([ONE_FILE_BUILD]);
    expect(APP_VARIANTS).not.toContain(ONE_FILE_BUILD);
    expect(ENDPOINT_OPERATIONS.map(({ name }) => name)).not.toContain(BUILD_FROM_MODULE);
    expect(APP_OPERATIONS.map(({ name }) => name)).not.toContain(BUILD_FROM_MODULE);
    expect(operations.map(({ name }) => name)).not.toContain(BUILD_FROM_MODULE);
    expect(addedOperations(APP_VARIANTS)).toEqual([]);
    expect(addedGuide(APP_VARIANTS)).toBe('');
    // The app knows the operation by name, to run it when an endpoint that turned the variant on calls it
    expect(OPT_IN_OPERATIONS.map(({ name }) => name)).toEqual([BUILD_FROM_MODULE]);
    expect(appOperation(BUILD_FROM_MODULE)).toBe(OPT_IN_OPERATIONS[0]);
  });

  it("changes neither get_dagboard nor the instructions where it's off", () => {
    expect(operationIn(getDagboard, APP_VARIANTS).inputSchema).toEqual(getDagboard.inputSchema);
    expect(instructionsMarkdown(undefined, ON)).toBe(instructionsMarkdown(undefined, APP_VARIANTS));
  });

  it('gives get_dagboard as_module, a nullable flag, and says what it gives, where on', () => {
    const changed = operationIn(getDagboard, ON);
    expect(Object.keys(properties(changed.inputSchema))).toEqual(['resource_id', 'with_code', 'as_module']);
    expect(changed.inputSchema.required).toEqual(['resource_id', 'with_code', 'as_module']);
    expect(properties(changed.inputSchema).as_module!.type).toEqual(['boolean', 'null']);
    expect(changed.description.startsWith(operationIn(getDagboard, APP_VARIANTS).description)).toBe(true);
    expect(changed.description).toContain('With as_module true');
    expect(changed.description.length).toBeLessThanOrEqual(maxDescription);
    expect(inputSchemaProblems(changed.inputSchema as Schema)).toEqual([]);
    expect(changed.gatewayMethods).toEqual(getDagboard.gatewayMethods);
  });

  it('adds build_from_module, a write with build_dagboard\'s gateway methods and an answer of its fields with lines, whose schemas keep the rules', () => {
    const [build] = addedOperations(ON);
    const dagboardBuild = ENDPOINT_OPERATIONS.find(({ name }) => name === BUILD_DAGBOARD)!;
    expect(build!.name).toBe(BUILD_FROM_MODULE);
    expect(build!.name).toMatch(namePattern);
    expect(build!.writes).toBe(true);
    expect(build!.gatewayMethods).toEqual(dagboardBuild.gatewayMethods);
    expect(build!.description.length).toBeLessThanOrEqual(maxDescription);
    expect(inputSchemaProblems(build!.inputSchema as Schema)).toEqual([]);
    expect(outputSchemaProblems(build!.outputSchema as Schema)).toEqual([]);
    expect(Object.keys(properties(build!.inputSchema))).toEqual(['resource_id', 'module', 'runtime', 'detail']);
    expect(properties(build!.inputSchema).detail).toEqual(properties(dagboardBuild.inputSchema).detail);
    expect(Object.keys(properties(build!.outputSchema as Schema))).toEqual(Object.keys(properties(dagboardBuild.outputSchema as Schema)));
    // Each entry that names a brick or a node has its line, in the short answer's lines too
    const items = (field: string) => properties(build!.outputSchema as Schema)[field]!.items as Schema;
    const object = (field: string) => ((items(field).anyOf as Schema[] | undefined)?.[0] ?? items(field));
    for (const field of ['failures', 'bricks', 'nodes', 'unshown']) {
      expect(Object.keys(properties(object(field)))).toContain('line');
    }
    for (const field of ['bricks', 'nodes']) {
      expect((items(field).anyOf as Schema[])[1]!.description).toContain('its line in the module');
    }
  });

  it("guides the model to the module format with a module that imports what it calls from dagboard, and names only the description's calls", () => {
    const guide = addedGuide(ON);
    expect(guide).toMatch(/^## Building from one module\n/);
    const [, module] = /```python\n([\s\S]*?)```/.exec(guide)!;
    const imported = /^from dagboard import (.*)$/m.exec(module!)![1]!.split(', ');
    for (const name of imported.filter((name) => name !== 'brick' && name !== 'tab')) {
      expect(module).toMatch(new RegExp(`\\b${name}\\(`));
    }
    const [build] = addedOperations(ON);
    for (const name of imported) expect(build!.description).toContain(name);
  });
});

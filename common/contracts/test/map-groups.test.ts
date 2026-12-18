// The map_groups variant: one of import_bundle's map entries may name, in steps, several steps that
// became the same bricks and widgets with the same note. Its argument is the variant's, so an engine
// that doesn't turn it on, as the multi-user edition, is offered neither the argument nor the
// instructions that invite it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { features, instructionsMarkdown, operationIn, sectionIn } from '../src/ai.ts';
import { featureSections } from '../src/ai/instructions.ts';
import { APP_VARIANTS } from '../src/mcp-app.ts';
import { inputSchemaProblems, maxDescription, type Schema } from './schema-rules.ts';

const ai = new URL('../ai/', import.meta.url);
const file = JSON.parse(readFileSync(new URL('operations/import_bundle.json', ai), 'utf8')) as Record<string, unknown>;
const importBundle = features.import_code.operations.find(({ name }) => name === 'import_bundle')!;
const importSection = featureSections.find(({ id }) => id === 'import')!;
const WITHOUT = APP_VARIANTS.filter((id) => id !== 'map_groups');
const properties = (schema: Schema) => schema.properties as Record<string, Schema>;
// The schema of one of the map's entries
const entryOf = (schema: Schema) => properties(schema).map!.items as Schema;
// The properties but those named
const omit = (schema: Schema, ...names: string[]) => Object.fromEntries(Object.entries(properties(schema)).filter(([name]) => !names.includes(name)));

const SHARES = "Steps that became the same bricks and widgets with the same note, such as a formula's groups across a sheet, may share one entry, which names them all in steps.";

describe('map_groups', () => {
  it("is on where the app's operations run", () => {
    expect(APP_VARIANTS).toContain('map_groups');
    expect(operationIn(importBundle, APP_VARIANTS).description.length).toBeLessThanOrEqual(maxDescription);
  });

  it("gives import_bundle's map entries a nullable steps beside a nullable step, and changes nothing else in its schema", () => {
    const schema = operationIn(importBundle, APP_VARIANTS).inputSchema;
    const entry = entryOf(schema);
    expect(entry.required).toEqual(['file', 'step', 'steps', 'bricks', 'widgets', 'note']);
    expect(properties(entry).step!.type).toEqual(['string', 'null']);
    expect(properties(entry).steps).toMatchObject({ type: ['array', 'null'], items: { type: 'string' } });
    expect(inputSchemaProblems(schema)).toEqual([]);
    // Apart from the map's description and its entries' step and steps, it's the file's schema
    expect(omit(entry, 'step', 'steps')).toEqual(omit(entryOf(file.inputSchema as Schema), 'step'));
    expect(omit(schema, 'map')).toEqual(omit(file.inputSchema as Schema, 'map'));
    expect(schema.required).toEqual((file.inputSchema as Schema).required);
  });

  it('says that steps which became the same bricks and widgets with the same note may share one entry, and still asks for every step', () => {
    const changed = sectionIn(importSection, APP_VARIANTS).markdown;
    expect(changed.join('\n')).toContain(
      `a map entry for every step of the code file, or every table, input and formula group of a workbook, the checks and the missing packages. ${SHARES}`,
    );
    // Only that line of the import section changes
    const without = sectionIn(importSection, WITHOUT).markdown;
    expect(changed.filter((line, i) => line !== without[i])).toHaveLength(1);
    const { description, inputSchema } = operationIn(importBundle, APP_VARIANTS);
    expect(description).toContain(
      'The report maps every step of the files to the bricks and widgets it became, or says why it was left out, with one entry for steps that became the same bricks and widgets with the same note',
    );
    expect((properties(inputSchema).map!.description as string)).toContain('Every step of the files');
  });

  it('leaves import_bundle and the sections as their files have them for an engine that turns it off', () => {
    for (const variants of [[], WITHOUT]) {
      const { description, implementation, inputSchema } = operationIn(importBundle, variants);
      expect({ description, implementation, inputSchema }).toEqual({ description: file.description, implementation: file.implementation, inputSchema: file.inputSchema });
      expect(instructionsMarkdown(['import'], variants)).not.toContain(SHARES);
    }
    expect(Object.keys(properties(entryOf(file.inputSchema as Schema)))).toEqual(['file', 'step', 'bricks', 'widgets', 'note']);
  });
});

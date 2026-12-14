// The save_by_draft variant: compute_dag's answer gives a draft, and save_dagboard takes it in place
// of dagboard_json. Its argument and result field are the variant's, so an engine that doesn't turn
// it on, as the multi-user edition, is offered neither, and the instructions say to save by draft
// only where it's on.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { instructionSections, instructionsMarkdown, operationIn, operations, sectionIn } from '../src/ai.ts';
import { APP_VARIANTS } from '../src/mcp-app.ts';
import { inputSchemaProblems, maxDescription, outputSchemaProblems, type Schema } from './schema-rules.ts';

const ai = new URL('../ai/', import.meta.url);
const file = (name: string) => JSON.parse(readFileSync(new URL(`operations/${name}.json`, ai), 'utf8')) as Record<string, unknown>;
const operation = (name: string, variants: readonly string[]) => operationIn(operations.find((op) => op.name === name)!, variants);
const properties = (schema: Schema) => schema.properties as Record<string, Schema>;

const BY_DRAFT =
  "- **By draft:** compute_dag's answer gives the dagboard it computed a `draft`. To save that dagboard unchanged, pass save_dagboard the `draft` in place of `dagboard_json`; if you've changed it since, pass `dagboard_json`.";

describe('save_by_draft', () => {
  it("is on where the app's operations run, after engine_fills, whose descriptions it repeats", () => {
    expect(APP_VARIANTS.indexOf('save_by_draft')).toBeGreaterThan(APP_VARIANTS.indexOf('engine_fills'));
    for (const name of ['compute_dag', 'save_dagboard']) {
      const description = operation(name, APP_VARIANTS).description;
      expect(description).toContain("bad node's ID, code and message");
      expect(description).toContain('Leave out the slots and layout modes the engine fills.');
      expect(description.length).toBeLessThanOrEqual(maxDescription);
    }
    expect(operation('save_dagboard', APP_VARIANTS).description).toContain('once compute_dag has proved it');
    // It changes neither operation's gateway methods
    for (const name of ['compute_dag', 'save_dagboard']) {
      expect(operation(name, APP_VARIANTS).gatewayMethods).toEqual(operation(name, ['compute_validates', 'engine_fills']).gatewayMethods);
    }
  });

  it('gives save_dagboard a nullable draft beside a nullable dagboard_json, and compute_dag and save_dagboard a draft in their results', () => {
    const save = operation('save_dagboard', APP_VARIANTS);
    expect(Object.keys(properties(save.inputSchema))).toEqual(['resource_id', 'dagboard_json', 'draft']);
    expect(save.inputSchema.required).toEqual(['resource_id', 'dagboard_json', 'draft']);
    expect(properties(save.inputSchema).dagboard_json!.type).toEqual(['string', 'null']);
    expect(properties(save.inputSchema).draft!.type).toEqual(['string', 'null']);
    expect(properties(save.outputSchema).draft).toMatchObject({ type: 'string' });
    expect(save.outputSchema.required).toEqual(['status', 'resource_id']);
    const compute = operation('compute_dag', APP_VARIANTS);
    expect(Object.keys(properties(compute.outputSchema))[0]).toBe('draft');
    expect(compute.inputSchema).toEqual(file('compute_dag').inputSchema);
    for (const op of [save, compute]) {
      expect(inputSchemaProblems(op.inputSchema)).toEqual([]);
      expect(outputSchemaProblems(op.outputSchema)).toEqual([]);
    }
  });

  it('says to save by draft when the dagboard is unchanged since it was computed, and with dagboard_json otherwise', () => {
    expect(operation('compute_dag', APP_VARIANTS).description).toContain(
      "Its answer's draft names the dagboard it computed: to save that dagboard unchanged, pass the draft to save_dagboard in place of the dagboard JSON.",
    );
    expect(operation('save_dagboard', APP_VARIANTS).description).toContain(
      "If you haven't changed the dagboard since compute_dag computed it, pass the draft from compute_dag's answer instead, with dagboard_json null, and the dagboard it computed is saved.",
    );
    const dagboards = instructionSections.find((s) => s.id === 'dagboards')!;
    const changed = sectionIn(dagboards, APP_VARIANTS).markdown;
    expect(changed).toContain(BY_DRAFT);
    expect(changed.indexOf(BY_DRAFT)).toBe(changed.indexOf("- **Editing:** keep every field you aren't changing.") + 1);
    expect(changed.length).toBe(sectionIn(dagboards, ['compute_validates', 'engine_fills']).markdown.length + 1);
  });

  it('leaves the operations, their schemas and the sections as their files have them for an engine that turns it off', () => {
    for (const name of ['compute_dag', 'save_dagboard']) {
      const { inputSchema, outputSchema, description } = operation(name, []);
      expect({ inputSchema, outputSchema, description }).toEqual({ inputSchema: file(name).inputSchema, outputSchema: file(name).outputSchema, description: file(name).description });
      expect(JSON.stringify(operation(name, ['compute_validates', 'engine_fills']))).not.toContain('draft');
    }
    expect(Object.keys(properties(operation('save_dagboard', []).inputSchema))).toEqual(['resource_id', 'dagboard_json']);
    expect(instructionsMarkdown(undefined, ['compute_validates', 'engine_fills'])).not.toContain('By draft');
    expect(instructionsMarkdown()).not.toContain('By draft');
  });
});

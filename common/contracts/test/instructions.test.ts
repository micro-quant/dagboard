import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  features,
  instructionSections,
  instructionsMarkdown,
  mcpOperations,
  operationIn,
  operations,
  sectionIn,
  sectionMarkdown,
  variants,
  widgetCatalog,
  type Operation,
} from '../src/ai.ts';
import { featureSections } from '../src/ai/instructions.ts';

const ai = new URL('../ai/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('index.json', ai), 'utf8'));
const all = instructionsMarkdown();
const section = (id: string) => instructionSections.find((s) => s.id === id)!.markdown.join('\n');

describe('instructions', () => {
  it("are the files in ai/instructions, in the order of ai/index.json, with the features' own", () => {
    const files = readdirSync(new URL('instructions/', ai)).map((f) => f.replace(/\.json$/, ''));
    const featured = Object.values(
      index.features as Record<string, { instructions: string[]; specialists: { instructions: string }[]; mcp?: { instructions: string[] } }>,
    ).flatMap((f) => [...f.instructions, ...f.specialists.map((s) => s.instructions), ...(f.mcp?.instructions ?? [])]);
    expect([...files].sort()).toEqual([...index.instructions, ...featured].sort());
    expect(instructionSections.map((s) => s.id)).toEqual(index.instructions);
  });

  it('cover bricks, Link Bricks, dagboards, apps and layout, after how to use the operations', () => {
    expect(index.instructions).toEqual(['operations', 'bricks', 'link-bricks', 'dagboards', 'layout', 'apps']);
  });

  it('teach Link Bricks: the marker, probe_url first, secrets by name, and what single-user can reach', () => {
    const links = section('link-bricks');
    expect(links).toMatch(/Mark it with `brick_kind = 'link'`/);
    expect(links).toMatch(/Try it with probe_url/);
    expect(links).toMatch(/`brick_secrets = \['TWELVEDATA_API_KEY'\]`/);
    expect(links).toMatch(/`cors\.browserCanRead` is false/);
    expect(links).toMatch(/Never take a key as an input/);
    expect(links).toMatch(/no database drivers/);
    expect(links).toMatch(/OpenAPI or Swagger spec/);
    // The worked example is a Link Brick, with the marker before its fixtures
    expect(links).toMatch(/\nbrick_kind = 'link'\n\ninput_fixtures = /);
  });

  it.each(instructionSections.map((s) => [s.id, s] as const))('%s is well formed', (id, s) => {
    expect(readFileSync(new URL(`instructions/${id}.json`, ai), 'utf8')).toMatch(/\n$/);
    expect(s.title).not.toBe('');
    expect(s.description).not.toBe('');
    for (const line of s.markdown) {
      expect(line).not.toMatch(/\n/);
      expect(line).not.toMatch(/\s$/);
      // The renderer gives each section its title as the only top-level heading.
      expect(line).not.toMatch(/^# /);
    }
    expect(sectionMarkdown(s).startsWith(`# ${s.title}\n\n`)).toBe(true);
  });

  it('render as one document, or only the sections asked for', () => {
    expect(all.match(/^# .*/gm)).toEqual(instructionSections.map((s) => `# ${s.title}`));
    expect(instructionsMarkdown(['layout'])).toBe(
      sectionMarkdown(instructionSections.find((s) => s.id === 'layout')!),
    );
    expect(() => instructionsMarkdown(['nope'])).toThrow(/no instruction section nope/);
  });

  it('mention every operation', () => {
    for (const op of operations) expect(all, op.name).toContain(op.name);
  });

  it("name no operation that only an MCP endpoint offers, since not every engine offers it, whatever the variants", () => {
    const varied = instructionsMarkdown(undefined, variants.map(({ id }) => id));
    for (const op of mcpOperations) {
      expect(all, op.name).not.toContain(op.name);
      expect(varied, op.name).not.toContain(op.name);
    }
  });

  it('match the section titles that operation descriptions refer to', () => {
    const titles = new Set(instructionSections.map((s) => s.title));
    const text = JSON.stringify(operations);
    for (const [, title] of text.matchAll(/the ([A-Z][a-z]+) instructions/g)) expect(titles).toContain(title);
  });

  it('leave out what only agents on the local stack use', () => {
    expect(all).not.toMatch(/mqctl|process-compose|localhost|\.venv|multiuser\/|userlibs\/|\.claude/);
  });

  it("fix the old prompt's drift", () => {
    // The worker reads input_fixtures, not fixtures.
    expect(section('bricks')).toMatch(/module-level dict named `input_fixtures`/);
    expect(all).not.toMatch(/\bfixtures = /);
    // A dataframe slot declares no arrays, as studio writes it.
    expect(all).not.toMatch(/"arrays": \["UNKNOWN"\]/);
    expect(section('dagboards')).toContain(
      '| unknown / dataframe | `{"dataframe": {"arrays": [], "colsIndex": [], "rowsIndex": []}}` |',
    );
    // A scalarmap slot maps to a MAP multimap.
    expect(section('dagboards')).toContain(
      '| T / scalarmap | `{"multimap": {"values": T, "container": "MAP"}}` |',
    );
  });

  it('describe passthrough nodes and modals as kept but not shown by studio', () => {
    expect(section('dagboards')).toMatch(
      /Studio keeps passthrough nodes when it saves a dagboard, but doesn't show or edit them/,
    );
    expect(section('dagboards')).toMatch(
      /Studio keeps them when it saves a dagboard, but doesn't show or edit them/,
    );
  });

  it('name widget slots that the catalogue has', () => {
    const slots = (subType: string) => {
      const w = widgetCatalog.find((x) => x.subType === subType)!;
      return [...w.inputs, ...w.outputs].map((s) => s.name);
    };
    expect(slots('Single Select')).toContain('Selections');
    expect(slots('Multi Select')).toContain('Selections');
    expect(slots('Table')).toContain('Selected Values');
    expect(slots('Network Graph')).toEqual(expect.arrayContaining(['Arcs', 'Nodes']));
    expect(slots('Form')).toContain('Record');
    expect(slots('Card')).toEqual(expect.arrayContaining(['Record', 'Picked Row']));
    for (const name of ['Selections', 'Selected Values', 'Arcs', 'Nodes', 'Record', 'Picked Row'])
      expect(section('dagboards')).toContain(name);
  });
});

describe('variants', () => {
  const sections = [...instructionSections, ...featureSections];
  // The chat's operations and the features' own
  const allOperations: readonly Operation<string>[] = [...operations, ...Object.values(features).flatMap((feature): readonly Operation<string>[] => feature.operations)];
  // Each section as its file has it, which an engine that turns no variant on renders
  const fileSections = sections.map(({ id }) => JSON.parse(readFileSync(new URL(`instructions/${id}.json`, ai), 'utf8')) as typeof sections[number]);
  // The Operations section's step for changing a dagboard, as every engine had it before any variant
  const VALIDATE_STEP =
    '5. **Changing dagboards.** To create, copy or change a dagboard, first load any dagboard you start from with get_dagboard. ' +
    'Check your result with validate_dagboard, and prove it computes with compute_dag, before you save it with save_dagboard.';

  it('are the files in ai/variants, in the order of ai/index.json, and change only sections and operations there are', () => {
    const files = readdirSync(new URL('variants/', ai)).map((f) => f.replace(/\.json$/, ''));
    expect([...files].sort()).toEqual([...index.variants].sort());
    expect(variants.map(({ id }) => id)).toEqual(index.variants);
    for (const variant of variants) {
      expect(variant.description).not.toBe('');
      for (const name of Object.keys(variant.operations)) expect(allOperations.map((op) => op.name), name).toContain(name);
      for (const id of Object.keys(variant.instructions)) expect(sections.map((section) => section.id), id).toContain(id);
      // Every change finds its line once, and each line it gives is well formed
      for (const section of sections) {
        for (const line of sectionIn(section, [variant.id]).markdown) {
          expect(line).not.toMatch(/\n|\s$|^# /);
        }
      }
    }
  });

  it('leave the sections and the operations as their files have them for an engine that turns none on, as the multi-user edition', () => {
    expect(instructionSections.map((section) => sectionIn(section, []))).toEqual(instructionSections);
    expect(instructionsMarkdown()).toBe(instructionsMarkdown(undefined, []));
    expect(instructionsMarkdown(sections.map(({ id }) => id))).toBe(fileSections.map(sectionMarkdown).join('\n'));
    expect(instructionsMarkdown(['operations'])).toContain(`${VALIDATE_STEP}\n`);
    for (const operation of operations) expect(operationIn(operation, [])).toBe(operation);
    for (const operation of operations) {
      const file = JSON.parse(readFileSync(new URL(`operations/${operation.name}.json`, ai), 'utf8')) as Record<string, unknown>;
      expect([operation.description, operation.implementation, operation.gatewayMethods]).toEqual([file.description, file.implementation, file.gatewayMethods]);
    }
    expect(Object.values(features).flatMap(({ instructions }) => instructions)).toEqual(
      Object.values(features).flatMap(({ instructions }) => instructions.map((section) => sectionIn(section, []))),
    );
  });

  it('compute_validates proves a dagboard with compute_dag, which validates it first, and then saves it, with no validate_dagboard step', () => {
    const variant = ['compute_validates'];
    const operationsSection = sectionIn(instructionSections[0]!, variant).markdown;
    expect(operationsSection).not.toContain(VALIDATE_STEP);
    expect(operationsSection).toContain(
      '5. **Changing dagboards.** To create, copy or change a dagboard, first load any dagboard you start from with get_dagboard. ' +
        'Prove your result computes with compute_dag, which validates it first and answers with its bad nodes, then save it with save_dagboard.',
    );
    // No section of a chat or a feature asks for validate_dagboard before compute_dag or save_dagboard
    const all = instructionsMarkdown(sections.map(({ id }) => id), variant);
    expect(all).not.toMatch(/Check your result with validate_dagboard|validate_dagboard(\*\*)? finds no bad nodes|validate_dagboard and compute_dag report/);
    // and nothing else changes: each section keeps its other lines, in order
    for (const section of sections) {
      const changed = sectionIn(section, variant).markdown;
      const replaced = (variants[0]!.instructions[section.id] ?? []).length;
      expect(changed.length).toBe(section.markdown.length);
      expect(changed.filter((line, i) => line !== section.markdown[i])).toHaveLength(replaced);
    }

    // The operations say so too, and compute_dag calls Validate before Compute
    const operation = (name: string) => operationIn(operations.find((op) => op.name === name)!, variant);
    expect(operation('compute_dag').description).toContain("A DAG that isn't valid computes nothing, and the error gives each bad node's ID, code and message, as validate_dagboard does.");
    expect(operation('compute_dag').gatewayMethods).toEqual(['mq.dag.DagService/Validate', 'mq.dag.DagService/Compute']);
    expect(operation('save_dagboard').description).toContain("its error gives each bad node's ID, code and message");
    expect(operation('validate_dagboard').description).toContain("so you don't need this before them");
    for (const name of ['compute_dag', 'save_dagboard', 'validate_dagboard']) {
      expect(operation(name).description).not.toMatch(/after validate_dagboard|Call validate_dagboard first|before save_dagboard/);
      expect(operation(name)).toEqual({ ...operations.find((op) => op.name === name)!, ...variants[0]!.operations[name] });
    }
    for (const op of operations.filter(({ name }) => !(name in variants[0]!.operations))) expect(operationIn(op, variant)).toBe(op);
  });

  it("map_groups lets one of import_bundle's map entries name the steps that became the same bricks and widgets, and still asks for every step", () => {
    const variant = ['map_groups'];
    const shares = 'Steps that became the same bricks and widgets with the same note, such as a formula\'s groups across a sheet, may share one entry, which names them all in steps.';
    const importSection = featureSections.find(({ id }) => id === 'import')!;
    const changed = sectionIn(importSection, variant).markdown.join('\n');
    expect(changed).toContain(`a map entry for every step of the code file, or every table, input and formula group of a workbook, the checks and the missing packages. ${shares}`);
    expect(importSection.markdown.join('\n')).not.toContain(shares);
    // Only that line changes
    expect(sectionIn(importSection, variant).markdown.filter((line, i) => line !== importSection.markdown[i])).toHaveLength(1);
    for (const section of sections.filter(({ id }) => id !== 'import')) expect(sectionIn(section, variant)).toBe(section);

    const importBundle = features.import_code.operations.find(({ name }) => name === 'import_bundle')!;
    const described = operationIn(importBundle, variant);
    expect(described.description).toContain('The report maps every step of the files to the bricks and widgets it became, or says why it was left out, with one entry for steps that became the same bricks and widgets with the same note');
    expect(described).toEqual({ ...importBundle, description: described.description });
    expect(importBundle.description).not.toContain('one entry for steps');
    // The map's entries take one step in step or several in steps, the other null, as every engine reads them
    const entry = (importBundle.inputSchema as { properties: { map: { description: string; items: { properties: Record<string, { type: unknown }>; required: string[] } } } }).properties.map;
    expect(entry.description).toContain('Every step of the files');
    expect(entry.items.properties.step!.type).toEqual(['string', 'null']);
    expect(entry.items.properties.steps!.type).toEqual(['array', 'null']);
    expect(entry.items.required).toEqual(['file', 'step', 'steps', 'bricks', 'widgets', 'note']);
  });

  it('refuse a variant there isn\'t, and a change whose line the section lacks', () => {
    expect(() => instructionsMarkdown(['operations'], ['nope'])).toThrow('no variant nope: the variants are compute_validates');
    expect(() => operationIn(operations[0]!, ['nope'])).toThrow('no variant nope');
    const moved = { ...instructionSections[0]!, markdown: instructionSections[0]!.markdown.filter((line) => line !== VALIDATE_STEP) };
    expect(() => sectionIn(moved, ['compute_validates'])).toThrow(/a variant replaces a line that the instruction section operations doesn't have once: 5\. \*\*Changing dagboards/);
  });
});

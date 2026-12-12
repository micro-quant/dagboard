import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  instructionSections,
  instructionsMarkdown,
  mcpOperations,
  operations,
  sectionMarkdown,
  widgetCatalog,
} from '../src/ai.ts';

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

  it("name no operation that only an MCP endpoint offers, since not every engine offers it", () => {
    for (const op of mcpOperations) expect(all, op.name).not.toContain(op.name);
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

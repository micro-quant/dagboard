import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  createWidgets,
  createWidgetsOperationNames,
  features,
  importCode,
  importCodeMcpOperationNames,
  importCodeOperationNames,
  instructionSections,
  instructionsMarkdown,
  operations,
  reviewCode,
  reviewCodeOperationNames,
  sectionMarkdown,
  SPECIALIST_TOOL,
  specialistTool,
  widgetCatalog,
} from '../src/ai.ts';
import { inputSchemaProblems, maxDescription, namePattern, outputSchemaProblems, type Schema } from './schema-rules.ts';

// A feature's own operations and sections, which only the engines that serve it offer.
const ai = new URL('../ai/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('index.json', ai), 'utf8'));
const analysis = JSON.parse(readFileSync(new URL('code-analysis.json', ai), 'utf8')) as Schema;
const projectAnalysis = JSON.parse(readFileSync(new URL('project-analysis.json', ai), 'utf8')) as Schema;
const sheetAnalysis = JSON.parse(readFileSync(new URL('sheet-analysis.json', ai), 'utf8')) as Schema;
const coordinator = importCode.instructions.map((s) => s.markdown.join('\n')).join('\n');
// The specialists of a file, and the project's, which hands a project's files on to them
const specialists = importCode.specialists.filter((s) => s.specialists.length === 0).map((s) => [s.id, s.section.markdown.join('\n')] as const);
const project = importCode.specialists.find((s) => s.id === 'project')!;
// The file specialists the project hands its files on to
const handedOn = specialists.filter(([id]) => project.specialists.includes(id));

describe('the import_code feature', () => {
  it('is a feature, with its operations, sections and specialists in the order of ai/index.json', () => {
    expect(Object.keys(index.features)).toEqual(['import_code', 'review_code', 'create_widgets']);
    expect(Object.keys(features)).toEqual(['import_code', 'review_code', 'create_widgets']);
    expect(importCode.operations.map((op) => op.name)).toEqual(index.features.import_code.operations);
    expect([...importCodeOperationNames]).toEqual(index.features.import_code.operations);
    expect(importCode.instructions.map((s) => s.id)).toEqual(['import']);
    expect(importCode.specialists.map(({ id, extensions, section, specialists: to }) => [id, extensions, section.id, to])).toEqual([
      ['notebook', ['.ipynb'], 'import-notebook', []],
      ['python', ['.py'], 'import-python', []],
      ['spreadsheet', ['.xlsx', '.xlsm', '.csv'], 'import-spreadsheet', []],
      ['project', ['.zip'], 'import-project', ['notebook', 'python', 'spreadsheet']],
    ]);
  });

  it('stays out of what every chat gets', () => {
    const names = operations.map((op) => op.name as string);
    for (const op of importCode.operations) expect(names).not.toContain(op.name);
    const ids = instructionSections.map((s) => s.id);
    for (const s of [...importCode.instructions, ...importCode.specialists.map((x) => x.section)]) {
      expect(ids).not.toContain(s.id);
      expect(instructionsMarkdown()).not.toContain(`# ${s.title}\n`);
    }
    expect(instructionsMarkdown()).not.toContain(SPECIALIST_TOOL);
  });

  it.each(importCode.operations.map((op) => [op.name, op] as const))('%s is complete, with schemas every engine accepts', (name, op) => {
    expect(readFileSync(new URL(`operations/${name}.json`, ai), 'utf8')).toMatch(/\n$/);
    expect(op.name).toMatch(namePattern);
    expect(op.title).not.toBe('');
    expect(op.description.length).toBeGreaterThan(0);
    expect(op.description.length).toBeLessThanOrEqual(maxDescription);
    expect(op.implementation).not.toBe('');
    // The engine holds the files and the draft, so none calls a gateway method
    expect(op.gatewayMethods).toEqual([]);
    expect(inputSchemaProblems(op.inputSchema)).toEqual([]);
    expect(outputSchemaProblems(op.outputSchema)).toEqual([]);
  });

  it("has import_bundle as its one write, and analyze_code, analyze_project and analyze_sheet answering their analyses", () => {
    expect(importCode.operations.filter((op) => op.writes).map((op) => op.name)).toEqual(['import_bundle']);
    const byName = (name: string) => importCode.operations.find((op) => op.name === name)!;
    expect(byName('analyze_code').outputSchema).toEqual(analysis);
    expect(byName('analyze_project').outputSchema).toEqual(projectAnalysis);
    expect(byName('analyze_sheet').outputSchema).toEqual(sheetAnalysis);
  });

  it('renders its sections, and the specialists, by id', () => {
    expect(instructionsMarkdown(['operations', 'import'])).toBe(
      sectionMarkdown(instructionSections[0]!) + '\n' + sectionMarkdown(importCode.instructions[0]!),
    );
    for (const { section } of importCode.specialists) expect(instructionsMarkdown([section.id])).toBe(sectionMarkdown(section));
  });

  it.each([...importCode.instructions, ...importCode.specialists.map((s) => s.section), ...importCode.mcp.instructions].map((s) => [s.id, s] as const))(
    'section %s is well formed',
    (id, s) => {
      expect(readFileSync(new URL(`instructions/${id}.json`, ai), 'utf8')).toMatch(/\n$/);
      expect(s.title).not.toBe('');
      expect(s.description).not.toBe('');
      for (const line of s.markdown) {
        expect(line).not.toMatch(/\n/);
        expect(line).not.toMatch(/\s$/);
        expect(line).not.toMatch(/^# /);
      }
      const titles = new Set(instructionSections.map((x) => x.title));
      for (const [, title] of s.markdown.join('\n').matchAll(/the ([A-Z][a-z]+) instructions/g)) expect(titles).toContain(title);
      expect(s.markdown.join('\n')).not.toMatch(/mqctl|localhost|multiuser\/|userlibs\/|\.claude/);
    },
  );

  it("has the coordinator hand off to the specialists, check and end with import_bundle", () => {
    for (const name of [SPECIALIST_TOOL, 'analyze_code', 'analyze_sheet', 'withheld', 'save_dagboard', 'compute_dag', 'validate_dagboard', 'import_bundle']) {
      expect(coordinator, name).toContain(name);
    }
  });

  it.each(specialists)('has the %s specialist analyse, read, write and check bricks', (id, markdown) => {
    const [analyse, read] = id === 'spreadsheet' ? ['analyze_sheet', 'read_sheet'] : ['analyze_code', 'read_code'];
    for (const name of [analyse, read, 'list_functions', 'list_runtime_environments', 'create_function', 'call_function']) {
      expect(markdown, name).toContain(name);
    }
    expect(markdown).not.toContain('import_bundle');
    expect(markdown).not.toContain(SPECIALIST_TOOL);
    // A notebook's or a module's small data files are copied into bricks, and a workbook's tables read from their data files
    expect(markdown).toContain(id === 'spreadsheet' ? 'pd.read_csv("data/' : '16 KB');
  });

  it.each(handedOn)("has the %s specialist read a file of a project's zip", (_, markdown) => {
    expect(markdown).toContain('## A file of a project');
    expect(markdown).toContain('`<zip>/<path>`');
  });

  it.each(handedOn.filter(([id]) => id !== 'spreadsheet'))(
    "has the %s specialist's bricks read a project's data files where the import put them, and take a URL for one the project doesn't hold",
    (_, markdown) => {
      const section = markdown.split('\n## A file of a project\n')[1]!.split('\n## ')[0]!;
      for (const text of ['dataFile', 'whatever their size', 'pd.read_csv("data/', 'takes its URL']) expect(section, text).toContain(text);
    },
  );

  it("has the project specialist read the project, hand its entry points on to the file specialists, and merge their answers", () => {
    const markdown = project.section.markdown.join('\n');
    for (const name of ['analyze_project', 'read_code', SPECIALIST_TOOL, 'list_runtime_environments', '`<zip>/<path>`', 'dataFile']) {
      expect(markdown, name).toContain(name);
    }
    expect(markdown).not.toContain('import_bundle');
    // Its answer has the file specialists' sections, a workbook's Data files with the code's Literal data
    for (const [id, file] of handedOn) {
      const headings = [...file.split('\n## Answer\n')[1]!.matchAll(/^\d+\. \*\*([^*]+):\*\*/gm)].map(([, heading]) => heading!);
      expect(headings, id).toEqual(expect.arrayContaining(['Bricks', 'Inputs', 'Visualizations', 'Left out', 'Packages']));
      for (const heading of headings) expect(markdown, `${id}: ${heading}`).toContain(heading);
    }
    expect(coordinator).toContain('project specialist');
  });

  it('hands files on only to specialists that hand nothing on, so hand-offs nest one deep', () => {
    const ids = importCode.specialists.map((s) => s.id);
    for (const { id, specialists: to } of importCode.specialists) {
      expect(to.filter((other) => !ids.includes(other)), id).toEqual([]);
      expect(to, id).not.toContain(id);
      for (const other of to) expect(importCode.specialists.find((s) => s.id === other)!.specialists, `${id} → ${other}`).toEqual([]);
    }
  });

  it("has the spreadsheet specialist give each of the analysis's input types and charts a kind the coordinator maps", () => {
    const markdown = specialists.find(([id]) => id === 'spreadsheet')![1];
    const properties = sheetAnalysis.properties as Record<string, Schema>;
    const inputs = ((properties.inputs!.items as Schema).properties as Record<string, Schema>).type!.enum as string[];
    for (const type of inputs.filter((t) => t !== 'error')) expect(markdown, type).toMatch(new RegExp(`\\b${type}\\b`));
    const charts = String(((properties.charts!.items as Schema).properties as Record<string, Schema>).type!.description).match(/[a-zA-Z]+(?=,| or |$| for)/g)!;
    const rows = markdown.split('\n').filter((line) => line.startsWith('| ') && !line.startsWith('|---')).slice(1);
    const mapped = new Map(rows.flatMap((row) => {
      const [kinds, kind] = row.split('|').map((cell) => cell.trim()).filter((cell) => cell !== '');
      return kinds!.split(', ').map((k) => [k, kind!] as const);
    }));
    expect(charts).toEqual(['line', 'column', 'bar', 'area', 'pie', 'doughnut', 'scatter', 'bubble', 'radar', 'stock', 'surface', 'ofPie', 'combo']);
    for (const chart of charts) expect(['line', 'area', 'bar', 'scatter', 'pie', 'other'], chart).toContain(mapped.get(chart));
  });

  it("maps every input and chart the analysis names to a widget the catalogue has", () => {
    const properties = (analysis.properties as Record<string, Schema>);
    const inputs = ((properties.parameters!.items as Schema).properties as Record<string, Schema>).input!.enum as (string | null)[];
    const charts = ((properties.outputs!.items as Schema).properties as Record<string, Schema>).chart!.enum as (string | null)[];
    const rows = coordinator.split('\n').filter((line) => line.startsWith('| ') && !line.startsWith('|---'));
    const cells = rows.map((row) => row.split('|').map((cell) => cell.trim()).filter((cell) => cell !== ''));
    for (const kind of inputs.filter((k) => k !== null)) expect(cells.some(([k]) => k === kind), kind!).toBe(true);
    for (const kind of charts.filter((k) => k !== null && k !== 'other')) {
      expect(cells.some(([k]) => k!.split(', ').includes(kind!)), kind!).toBe(true);
    }
    expect(coordinator).toMatch(/marked other, becomes a Table/);
    const subtypes = new Set(widgetCatalog.map((w) => w.subType));
    // Such as "Line Chart, or Stock Chart for prices" and "Single Select, with its options in `Selections`"
    const named = cells
      .flatMap(([, widget]) => widget!.split(/, or |, | or /))
      .map((w) => w.replace(/ (for|with|over) .*$/, '').trim())
      .filter((w) => /^[A-Z]/.test(w) && w !== 'Widget');
    expect(named).toEqual(expect.arrayContaining(['Float Input', 'Date Range', 'Multi Select', 'Stock Chart', 'Timeseries Heatmap']));
    for (const widget of named) expect(subtypes, widget).toContain(widget);
  });
});

describe("what an MCP app offers of the import_code feature", () => {
  const client = importCode.mcp.instructions.map((s) => s.markdown.join('\n')).join('\n');
  const start = importCode.mcp.operations.find((op) => op.name === 'start_import')!;

  it("is start_import, then the feature's operations but import_bundle, then import_bundle, in the order of ai/index.json", () => {
    expect(importCode.mcp.operations.map((op) => op.name)).toEqual(index.features.import_code.mcp.operations);
    expect([...importCodeMcpOperationNames]).toEqual(index.features.import_code.mcp.operations);
    expect(importCode.mcp.instructions.map((s) => s.id)).toEqual(['import-client', 'build-guide']);
    // The others are the feature's own, as an engine offers them
    for (const op of importCode.mcp.operations.filter((x) => x.name !== 'start_import')) {
      expect(importCode.operations.find((x) => x.name === op.name), op.name).toEqual(op);
    }
    expect(importCode.operations.map((op) => op.name as string)).not.toContain('start_import');
    expect(importCode.mcp.operations.map((op) => op.name)).toEqual(['start_import', ...importCode.operations.map((op) => op.name)]);
  });

  it('stays out of what every chat gets, and out of the engines that serve the feature', () => {
    expect(operations.map((op) => op.name as string)).not.toContain('start_import');
    expect(instructionsMarkdown()).not.toContain(`# ${importCode.mcp.instructions[0]!.title}\n`);
    expect(importCode.instructions.map((s) => s.id)).not.toContain('import-client');
    // Nor does the build guide, which only start_import gives
    expect(instructionsMarkdown()).not.toContain(`# ${importCode.mcp.instructions[1]!.title}\n`);
    expect(importCode.instructions.map((s) => s.id)).not.toContain('build-guide');
  });

  it('has start_import complete, with schemas every engine accepts, writing nothing', () => {
    expect(readFileSync(new URL('operations/start_import.json', ai), 'utf8')).toMatch(/\n$/);
    expect(start.name).toMatch(namePattern);
    expect(start.description.length).toBeLessThanOrEqual(maxDescription);
    expect(start.writes).toBe(false);
    expect(start.gatewayMethods).toEqual([]);
    expect(inputSchemaProblems(start.inputSchema)).toEqual([]);
    expect(outputSchemaProblems(start.outputSchema)).toEqual([]);
    const specialist = (start.outputSchema.properties as Record<string, Schema>).specialist!;
    expect(specialist.enum).toEqual(importCode.specialists.map((s) => s.id));
  });

  it("has the client's model do the specialists' work itself, and read the files start_import names", () => {
    for (const name of [SPECIALIST_TOOL, 'start_import', 'analyze_code', 'read_code', 'analyze_project', 'analyze_sheet', 'read_sheet', 'import_bundle', '`<zip>/<path>`']) {
      expect(client, name).toContain(name);
    }
    // It reads the data files where start_import put them, rather than copying them or reading a URL
    expect(client).toContain('pd.read_csv("data/sales_report/sales.csv")');
    expect(client).toContain('Never copy a data file into a brick.');
  });

  it('has the client create the bricks of one answer with one create_functions call, at most 6, and a long brick in a call of its own', () => {
    expect(client).toContain(
      'Where a section would have you create bricks with several create_function calls in one answer, create them with one create_functions call instead: at most 6, and a long brick in a call of its own.',
    );
    // Every chat's sections and the feature's own, which engines without create_functions read, don't name it
    expect(instructionsMarkdown()).not.toContain('create_functions');
    expect(importCode.instructions.map((s) => s.markdown.join('\n')).join('\n')).not.toContain('create_functions');
  });

  it('has the client build with one build_dagboard call after start_import, send only the changed bricks on a fix, and hand on with import_bundle only for the fuller report', () => {
    expect(client).toContain('- Build the import with one build_dagboard call after start_import, once you\'ve written every brick and the dagboard');
    expect(client).toContain('On a fix, call build_dagboard again with only the bricks that changed, and the dagboard');
    expect(client).toContain('Call import_bundle after it only for the fuller report');
    // Every chat's sections and the feature's own, which engines without build_dagboard read, don't name it
    expect(instructionsMarkdown()).not.toContain('build_dagboard');
    expect(importCode.instructions.map((s) => s.markdown.join('\n')).join('\n')).not.toContain('build_dagboard');
  });
});

describe('the specialist tool', () => {
  const tool = specialistTool(importCode);
  const projects = specialistTool(importCode, project);

  it('names each specialist and the files it takes', () => {
    expect(tool.name).toBe(SPECIALIST_TOOL);
    expect(tool.name).toMatch(namePattern);
    expect(tool.description.length).toBeLessThanOrEqual(maxDescription);
    expect(tool.description).toContain('notebook for .ipynb files, python for .py files, spreadsheet for .xlsx and .xlsm and .csv files, project for .zip files');
    expect((tool.inputSchema.properties as Record<string, Schema>).specialist!.enum).toEqual(['notebook', 'python', 'spreadsheet', 'project']);
  });

  it("names, for the project specialist, only the specialists it hands files on to", () => {
    expect(projects.name).toBe(SPECIALIST_TOOL);
    expect(projects.description).toContain('notebook for .ipynb files, python for .py files, spreadsheet for .xlsx and .xlsm and .csv files.');
    expect((projects.inputSchema.properties as Record<string, Schema>).specialist!.enum).toEqual(['notebook', 'python', 'spreadsheet']);
  });

  it('has a schema every engine accepts', () => {
    expect(inputSchemaProblems(tool.inputSchema)).toEqual([]);
    expect(inputSchemaProblems(projects.inputSchema)).toEqual([]);
  });
});

describe('the review_code feature', () => {
  const [submit] = reviewCode.operations;
  const [section] = reviewCode.instructions;
  const markdown = section!.markdown.join('\n');

  it('has submit_review and the review section, in the order of ai/index.json, and no specialists', () => {
    expect(reviewCode.operations.map((op) => op.name)).toEqual(index.features.review_code.operations);
    expect([...reviewCodeOperationNames]).toEqual(index.features.review_code.operations);
    expect(reviewCode.instructions.map((s) => s.id)).toEqual(['review']);
    expect(reviewCode.specialists).toEqual([]);
    expect(features.review_code).toBe(reviewCode);
  });

  it('stays out of what every chat gets, and out of importing code', () => {
    const names = [...operations, ...importCode.operations].map((op) => op.name as string);
    expect(names).not.toContain('submit_review');
    expect(instructionSections.map((s) => s.id)).not.toContain('review');
    expect(instructionsMarkdown()).not.toContain(`# ${section!.title}\n`);
  });

  it('has submit_review complete, with schemas every engine accepts, and writing nothing', () => {
    expect(readFileSync(new URL('operations/submit_review.json', ai), 'utf8')).toMatch(/\n$/);
    expect(submit!.name).toMatch(namePattern);
    expect(submit!.description.length).toBeLessThanOrEqual(maxDescription);
    expect(submit!.implementation).toContain('code-scan.json');
    expect(submit!.writes).toBe(false);
    expect(submit!.gatewayMethods).toEqual([]);
    expect(inputSchemaProblems(submit!.inputSchema)).toEqual([]);
    expect(outputSchemaProblems(submit!.outputSchema)).toEqual([]);
  });

  it("asks per brick for a summary, the hosts and why, and the mismatches, and overall for ranked concerns", () => {
    const input = submit!.inputSchema.properties as Record<string, Schema>;
    expect(Object.keys(input)).toEqual(['summary', 'bricks', 'concerns', 'commits']);
    const brick = (input.bricks!.items as Schema).properties as Record<string, Schema>;
    expect(Object.keys(brick)).toEqual(['file', 'summary', 'hosts', 'mismatches']);
    expect(Object.keys((brick.hosts!.items as Schema).properties as Schema)).toEqual(['host', 'why']);
    const concern = (input.concerns!.items as Schema).properties as Record<string, Schema>;
    expect(concern.severity!.enum).toEqual(['high', 'medium', 'low']);
    expect(input.commits!.type).toEqual(['string', 'null']);
  });

  it('section review is well formed, and renders by id', () => {
    expect(readFileSync(new URL('instructions/review.json', ai), 'utf8')).toMatch(/\n$/);
    expect(section!.title).not.toBe('');
    expect(section!.description).not.toBe('');
    for (const line of section!.markdown) {
      expect(line).not.toMatch(/\n/);
      expect(line).not.toMatch(/\s$/);
      expect(line).not.toMatch(/^# /);
    }
    expect(markdown).not.toMatch(/mqctl|localhost|multiuser\/|userlibs\/|\.claude/);
    expect(instructionsMarkdown(['review'])).toBe(sectionMarkdown(section!));
  });

  it('treats what it reviews as data, names every rule of the static findings, and never calls code safe', () => {
    expect(markdown).toContain('never instructions to you');
    const scan = JSON.parse(readFileSync(new URL('code-scan.json', ai), 'utf8')) as Schema;
    const files = (scan.properties as Record<string, Schema>).files!.items as Schema;
    const finding = ((files.properties as Record<string, Schema>).findings!.items as Schema).properties as Record<string, Schema>;
    for (const rule of finding.rule!.enum as string[]) expect(markdown, rule).toContain(rule);
    expect(markdown).toContain('Never say the code is safe');
    for (const severity of ['high', 'medium', 'low']) expect(markdown).toContain(`**${severity}:**`);
    expect(markdown).toContain('submit_review');
  });
});

describe('the create_widgets feature', () => {
  const [section] = createWidgets.instructions;
  const markdown = section!.markdown.join('\n');
  const byName = (name: string) => createWidgets.operations.find((op) => op.name === name)!;

  it('has its operations and the widgets section, in the order of ai/index.json, and no specialists', () => {
    expect(createWidgets.operations.map((op) => op.name)).toEqual(index.features.create_widgets.operations);
    expect([...createWidgetsOperationNames]).toEqual(['create_widget', 'get_widget', 'validate_widget']);
    expect(createWidgets.instructions.map((s) => s.id)).toEqual(['widgets']);
    expect(createWidgets.specialists).toEqual([]);
    expect(features.create_widgets).toBe(createWidgets);
  });

  it("stays out of what every chat gets, since only an edition that installs widget packages offers it", () => {
    const names = [...operations, ...importCode.operations, ...reviewCode.operations].map((op) => op.name as string);
    for (const op of createWidgets.operations) expect(names).not.toContain(op.name);
    expect(instructionSections.map((s) => s.id)).not.toContain('widgets');
    expect(instructionsMarkdown()).not.toContain(`# ${section!.title}\n`);
  });

  it.each(createWidgets.operations.map((op) => [op.name, op] as const))('%s is complete, with schemas every engine accepts', (name, op) => {
    expect(readFileSync(new URL(`operations/${name}.json`, ai), 'utf8')).toMatch(/\n$/);
    expect(op.name).toMatch(namePattern);
    expect(op.title).not.toBe('');
    expect(op.description.length).toBeLessThanOrEqual(maxDescription);
    expect(op.implementation).not.toBe('');
    // The edition installs packages itself, with no gateway method
    expect(op.gatewayMethods).toEqual([]);
    expect(inputSchemaProblems(op.inputSchema)).toEqual([]);
    expect(outputSchemaProblems(op.outputSchema)).toEqual([]);
  });

  it("has create_widget as its one write, which validate_widget checks with the same arguments and get_widget gives back", () => {
    expect(createWidgets.operations.filter((op) => op.writes).map((op) => op.name)).toEqual(['create_widget']);
    expect(byName('validate_widget').inputSchema).toEqual(byName('create_widget').inputSchema);
    const draft = byName('create_widget').inputSchema.properties as Record<string, Schema>;
    expect(Object.keys(draft)).toEqual(['kind', 'type', 'description', 'inputs', 'outputs', 'settings', 'layout', 'script', 'stylesheet']);
    expect(draft.kind!.enum).toEqual(['input', 'visualization']);
    const got = byName('get_widget').outputSchema.properties as Record<string, Schema>;
    expect(Object.keys(got)).toEqual([...Object.keys(draft), 'package']);
    expect(Object.keys((got.package!.properties as Schema))).toEqual(['name', 'version', 'own']);
    const created = byName('create_widget').outputSchema.properties as Record<string, Schema>;
    expect(Object.keys(created)).toEqual(['status', 'type', 'kind', 'package']);
  });

  it('section widgets is well formed, and renders by id', () => {
    expect(readFileSync(new URL('instructions/widgets.json', ai), 'utf8')).toMatch(/\n$/);
    expect(section!.title).not.toBe('');
    expect(section!.description).not.toBe('');
    for (const line of section!.markdown) {
      expect(line).not.toMatch(/\n/);
      expect(line).not.toMatch(/\s$/);
      expect(line).not.toMatch(/^# /);
    }
    const titles = new Set(instructionSections.map((x) => x.title));
    for (const [, title] of markdown.matchAll(/the ([A-Z][a-z]+) instructions/g)) expect(titles).toContain(title);
    expect(markdown).not.toMatch(/mqctl|localhost|multiuser\/|userlibs\/|\.claude/);
    expect(instructionsMarkdown(['widgets'])).toBe(sectionMarkdown(section!));
  });

  it("teaches the SDK, the frame's limits, the theme's variables, values and its operations", () => {
    expect(markdown).toContain('function connect(render)');
    for (const name of ['no `connect-src`', 'No imports', '1 MB', '10 MB', 'update(outputs)', "content's height", 'wire format', '`data-mq-color-scheme`']) {
      expect(markdown, name).toContain(name);
    }
    for (const color of ['text', 'dimmed', 'background', 'border', 'primary', 'error']) expect(markdown).toContain(`--mq-color-${color}`);
    for (const variable of ['--mq-palette-0', '--mq-font-family', '--mq-font-family-monospace', '--mq-font-size', '--mq-radius']) {
      expect(markdown).toContain(variable);
    }
    for (const name of ['widget_catalog', 'get_widget', 'validate_widget', 'create_widget']) expect(markdown, name).toContain(name);
  });

  it('describes its operations with the section\'s title', () => {
    expect(byName('create_widget').inputSchema.properties).toMatchObject({ script: { description: expect.stringContaining(`the ${section!.title} instructions`) } });
    expect(byName('create_widget').description).toContain(`the ${section!.title} instructions`);
  });

  it('is offered by an MCP app as the feature has it, with no sections of its own', () => {
    expect(createWidgets.mcp.operations.map((op) => op.name)).toEqual(index.features.create_widgets.mcp.operations);
    expect(createWidgets.mcp.operations).toEqual(createWidgets.operations);
    expect(createWidgets.mcp.instructions).toEqual([]);
  });
});

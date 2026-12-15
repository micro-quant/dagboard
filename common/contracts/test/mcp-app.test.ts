import { describe, expect, it } from 'vitest';
import { createWidgets, importCode, instructionSections, instructionsMarkdown, mcpOperations, operations, sectionIn, sectionMarkdown } from '../src/ai.ts';
import { MAX_DATA_FILES, MAX_FILE_BYTES } from '../src/code-import.ts';
import {
  APP_ENTRY,
  APP_OPERATIONS,
  APP_ROOT_ID,
  APP_STYLES,
  APP_VARIANTS,
  appOperation,
  appResourceHtml,
  CLIENT_SECTIONS,
  clientInstructions,
  confirmedInApp,
  DATA_FILE_WRITES,
  ENDPOINT_OPERATIONS,
  ENDPOINT_SECTIONS,
  endpointInstructions,
  IMPORT_FILE_OPERATIONS,
  importDataFolder,
  importDataPath,
  importFilesProblem,
  importInstructions,
  importSpecialist,
  isSheet,
  isWorkbook,
  MAX_GUIDE_CHARS,
  ranInTabAnswer,
  readAnswer,
  READ_INSTRUCTIONS,
  readOnlyInApp,
  SEARCH_FUNCTIONS,
  START_IMPORT,
  START_IMPORT_FIRST,
  WITHHOLDING_OPERATIONS,
} from '../src/mcp-app.ts';

// The import's sections as a client's model follows them: without Importing code's hand-off to a
// specialist, step 1, and a specialist's Answer, which the model skips, since it coordinates the
// import and does the specialist's work itself
const followed = (markdown: string) =>
  markdown.replace(/\n## 1\. Hand the code to its specialist\n[^]*?\n(?=## )/, '\n').replace(/\n\n## Answer\n[^]*?\n(?=\n# |$)/, '\n');

describe("the UI resource's page", () => {
  it('loads the entry and its CSS from the app’s files, by absolute URLs, and has the root', () => {
    const html = appResourceHtml('https://dagboard.ai/');
    expect(html).toContain(`<link rel="stylesheet" href="https://dagboard.ai/${APP_STYLES}" />`);
    expect(html).toContain(`<script type="module" src="https://dagboard.ai/${APP_ENTRY}"></script>`);
    expect(html).toContain(`<div id="${APP_ROOT_ID}"></div>`);
    expect(html).not.toContain('<base');
  });

  it('follows a base under a path, and escapes what an attribute can’t hold', () => {
    expect(appResourceHtml('https://dagboard.ai/app/')).toContain('src="https://dagboard.ai/app/mcp-app/app.js"');
    expect(appResourceHtml('https://x.test/a"b/')).toContain('href="https://x.test/a%22b/mcp-app/app.css"');
  });
});

describe("the endpoint's answer", () => {
  it('names the operation and the call', () => {
    expect(readAnswer({ operation: 'compute_dag', call: 'c1' })).toEqual({ operation: 'compute_dag', call: 'c1' });
    expect(readAnswer({ operation: 'compute_dag' })).toEqual({ operation: 'compute_dag' });
    expect(readAnswer({ operation: 'compute_dag', call: '' })).toEqual({ operation: 'compute_dag' });
  });

  it("says when the call already ran in the user's tab, through the relay", () => {
    expect(readAnswer({ operation: 'compute_dag', call: 'c1', ranInTab: true, output: '{}' })).toEqual({ operation: 'compute_dag', call: 'c1', ranInTab: true });
    expect(readAnswer({ operation: 'compute_dag', ranInTab: 'yes' })).toEqual({ operation: 'compute_dag' });
  });

  it("gives a call that ran in the tab its JSON output once, as JSON, with the same keys, order and values", () => {
    for (const text of [
      '{"items":[{"runtime":"microquant/pyodide","label":"Python \\"3.13\\""}],"next":null}',
      '{"nodes": 3, "z": {"b": 1.5, "a": [true, "x"]}, "id": "12345678901234567890"}',
      '[]',
      ' [1, {"é": "\\u00e9"}]\n',
    ]) {
      const answer = ranInTabAnswer('compute_dag', 'c1', text);
      expect(answer).toEqual({ operation: 'compute_dag', call: 'c1', ranInTab: true, outputJson: JSON.parse(text) });
      expect(answer).not.toHaveProperty('output');
      expect(JSON.stringify(answer.outputJson)).toBe(JSON.stringify(JSON.parse(text)));
      // No escaped copy of the output in what such a client gives the model
      expect(JSON.stringify(answer)).toBe(`{"operation":"compute_dag","call":"c1","ranInTab":true,"outputJson":${JSON.stringify(JSON.parse(text))}}`);
      expect(readAnswer(answer)).toEqual({ operation: 'compute_dag', call: 'c1', ranInTab: true });
    }
  });

  it("gives a call that ran in the tab any other text as it is, in output", () => {
    for (const text of [
      '# Writing bricks\n\nA brick is a function.',
      'The user declined to save the dagboard.',
      'compute_dag failed: {"nodes": 3} is not a dagboard',
      '{"nodes": 3',
      '"a string"',
      '42',
      'null',
      '',
      // What a parsed object or number wouldn't give back the same
      '{"b": 1, "2": 2}',
      '[{"rows": {"10": "x"}}]',
      '{"count": 12345678901234567890}',
      '{"big": 1e400}',
    ]) {
      expect(ranInTabAnswer('compute_dag', 'c1', text)).toEqual({ operation: 'compute_dag', call: 'c1', ranInTab: true, output: text });
    }
  });

  it('is nothing without an operation', () => {
    expect(readAnswer(undefined)).toBeUndefined();
    expect(readAnswer('compute_dag')).toBeUndefined();
    expect(readAnswer({ call: 'c1' })).toBeUndefined();
    expect(readAnswer({ operation: '' })).toBeUndefined();
  });
});

describe("the app's operations", () => {
  it("are the chat's, then search_functions, create_functions and build_dagboard, then the import's, with those that read its files after start_import, then create_widgets'", () => {
    expect(APP_OPERATIONS.map((op) => op.name)).toEqual(
      [...operations, ...mcpOperations.slice(1), ...importCode.mcp.operations, ...createWidgets.mcp.operations].map((op) => op.name),
    );
    expect(appOperation(SEARCH_FUNCTIONS)?.name).toBe('search_functions');
    expect(readOnlyInApp(appOperation(SEARCH_FUNCTIONS)!)).toBe(true);
    expect(new Set(APP_OPERATIONS.map((op) => op.name)).size).toBe(APP_OPERATIONS.length);
    expect(appOperation(START_IMPORT)?.name).toBe(START_IMPORT);
    expect(appOperation('ask_specialist')).toBeUndefined();
    expect(IMPORT_FILE_OPERATIONS).toEqual(['analyze_code', 'read_code', 'analyze_project', 'analyze_sheet', 'read_sheet', 'import_bundle']);
    expect(WITHHOLDING_OPERATIONS.map(appOperation).map((op) => op?.name)).toEqual(['call_function', 'compute_dag']);
  });

  it("that read the import's files say to call start_import first, and the import's operations as the app's own conversion gets them don't", () => {
    expect(START_IMPORT_FIRST).toBe('Call start_import first, which hands the app the files.');
    for (const name of IMPORT_FILE_OPERATIONS) {
      const own = importCode.operations.find((op) => op.name === name)!;
      expect(appOperation(name), name).toEqual({ ...own, description: `${own.description} ${START_IMPORT_FIRST}` });
      expect(own.description, name).not.toContain('start_import');
    }
    for (const op of APP_OPERATIONS.filter(({ name }) => !IMPORT_FILE_OPERATIONS.includes(name))) {
      expect(op.description, op.name).not.toContain(START_IMPORT_FIRST);
    }
  });

  it("are confirmed by the user when they write, apart from import_bundle, which saves nothing there", () => {
    expect(APP_OPERATIONS.filter(confirmedInApp).map((op) => op.name)).toEqual(['create_function', 'save_dagboard', 'create_functions', 'build_dagboard', 'create_widget']);
  });

  it('are read-only unless they write, or put data files in the workspace', () => {
    expect(DATA_FILE_WRITES.map(appOperation).map((op) => op?.name)).toEqual(['start_import', 'analyze_project', 'analyze_sheet']);
    expect(APP_OPERATIONS.filter((op) => !readOnlyInApp(op)).map((op) => op.name)).toEqual([
      'create_function', 'save_dagboard', 'create_functions', 'build_dagboard', 'start_import', 'analyze_project', 'analyze_sheet', 'import_bundle', 'create_widget',
    ]);
  });
});

describe("the endpoint's operations", () => {
  it('are read_instructions, which the endpoint answers itself, then those the app runs, search_functions among them', () => {
    expect(ENDPOINT_OPERATIONS.map((op) => op.name)).toEqual([READ_INSTRUCTIONS, ...APP_OPERATIONS.map((op) => op.name)]);
    expect(ENDPOINT_OPERATIONS.slice(1)).toEqual(APP_OPERATIONS);
    expect(appOperation(READ_INSTRUCTIONS)).toBeUndefined();
    expect(ENDPOINT_OPERATIONS.filter((op) => op.name === SEARCH_FUNCTIONS)).toHaveLength(1);
  });

  it("give with read_instructions the sections the app's own assistant reads with it, but the one its system prompt carries", () => {
    expect(CLIENT_SECTIONS).toEqual(['bricks', 'link-bricks', 'dagboards', 'layout', 'apps', 'widgets']);
    expect(CLIENT_SECTIONS).toEqual([...instructionSections, ...createWidgets.instructions].map((s) => s.id).slice(1));
    const [read] = mcpOperations;
    const { sections } = read!.inputSchema.properties as Record<string, { items: { enum: string[] } }>;
    expect(sections!.items.enum).toEqual(CLIENT_SECTIONS);
  });

  it("give with the endpoint's read_instructions Using the operations too, which the server's instructions leave out, and say an import reads the build guide", () => {
    expect(ENDPOINT_SECTIONS).toEqual(['operations', ...CLIENT_SECTIONS]);
    const [read] = ENDPOINT_OPERATIONS;
    const [file] = mcpOperations;
    // The operation as its file has it, but what it gives and says
    const { description, implementation, inputSchema, ...rest } = read!;
    const others: Record<string, unknown> = { ...file! };
    for (const key of ['description', 'implementation', 'inputSchema']) delete others[key];
    expect(rest).toEqual(others);
    const { sections } = inputSchema.properties as Record<string, { type: string[]; items: { type: string; enum: string[] } }>;
    expect(sections).toMatchObject({ type: ['array', 'null'], items: { type: 'string', enum: ENDPOINT_SECTIONS } });
    expect(inputSchema).toMatchObject({ required: ['sections'], additionalProperties: false });
    expect(description).toContain("An import doesn't need it first: start_import gives a build guide, which says when to read a section");
    expect(implementation).toContain('for null, every chat section, operations first');
    // The chat's own is as it was
    expect((file!.inputSchema.properties as Record<string, { items: { enum: string[] } }>).sections!.items.enum).toEqual(CLIENT_SECTIONS);
  });

  it("answer read_instructions with the sections' Markdown, every one for null, or those named in the order given", () => {
    const all = clientInstructions(null);
    expect(all).toBe(instructionsMarkdown(CLIENT_SECTIONS));
    expect(all).toContain('# Link Bricks\n');
    expect(all).toContain('# Input and Viz Bricks\n');
    expect(all).not.toContain(`# ${instructionSections[0]!.title}\n`);
    expect(clientInstructions(['widgets', 'bricks', 'widgets'])).toBe(instructionsMarkdown(['widgets', 'bricks']));
  });

  it("give the sections as the app's operations behave with APP_VARIANTS, and as their files have them without", () => {
    expect(APP_VARIANTS).toEqual(['compute_validates', 'engine_fills', 'save_by_draft', 'map_groups']);
    expect(clientInstructions(null, APP_VARIANTS)).toBe(instructionsMarkdown(CLIENT_SECTIONS, APP_VARIANTS));
    expect(clientInstructions(['apps'], APP_VARIANTS)).toContain('1. **compute_dag** finds no bad nodes: it validates the dagboard before it computes it.');
    expect(clientInstructions(['apps'])).toContain('1. **validate_dagboard** finds no bad nodes.');
    const notebook = importSpecialist('sales.ipynb')!;
    expect(importInstructions(notebook, APP_VARIANTS)).toBe(
      followed(instructionsMarkdown(['import-client', 'build-guide', 'import-notebook', 'import'], APP_VARIANTS)),
    );
    expect(importInstructions(notebook, APP_VARIANTS)).not.toMatch(/Check your result with validate_dagboard|validate_dagboard(\*\*)? finds no bad nodes/);
    expect(importInstructions(notebook)).toContain('1. validate_dagboard finds no bad nodes, and compute_dag gives every node results');
  });

  it('refuse no section, or one read_instructions doesn\'t give, naming those it does', () => {
    expect(() => clientInstructions([])).toThrow('sections names no section: pass null for every section');
    expect(() => clientInstructions(['bricks', 'operations', 'nope'])).toThrow(
      'there is no section operations, nope. The sections are bricks, link-bricks, dagboards, layout, apps, widgets.',
    );
    expect(() => endpointInstructions([])).toThrow('sections names no section: pass null for every section');
    expect(() => endpointInstructions(['bricks', 'import', 'nope'])).toThrow(
      'there is no section import, nope. The sections are operations, bricks, link-bricks, dagboards, layout, apps, widgets.',
    );
  });

  it("answer the endpoint's read_instructions with Using the operations first for null, and as the app's operations behave", () => {
    expect(endpointInstructions(null, APP_VARIANTS)).toBe(instructionsMarkdown(ENDPOINT_SECTIONS, APP_VARIANTS));
    expect(endpointInstructions(null).startsWith(`# ${instructionSections[0]!.title}\n`)).toBe(true);
    expect(endpointInstructions(['operations'], APP_VARIANTS)).toBe(sectionMarkdown(sectionIn(instructionSections[0]!, APP_VARIANTS)));
    expect(endpointInstructions(['widgets', 'bricks', 'widgets'])).toBe(clientInstructions(['widgets', 'bricks']));
  });
});

describe("an import's files", () => {
  const file = (name: string, size = 10) => ({ name, size });

  it('are a code file, then its data files', () => {
    expect(importFilesProblem([file('sales.ipynb'), file('prices.csv')], { text: false })).toBeUndefined();
    expect(importFilesProblem([file('model.py')], { text: true })).toBeUndefined();
    expect(importFilesProblem([file('Project.ZIP')], { text: false })).toBeUndefined();
    expect(importFilesProblem([file('book.xlsx')], { text: false })).toBeUndefined();
    expect(importFilesProblem([file('book.XLSM')], { text: false })).toBeUndefined();
    expect(importFilesProblem([], { text: false })).toMatch(/code file first/);
    expect(importFilesProblem([file('prices.json'), file('sales.ipynb')], { text: false })).toBe(
      "prices.json isn't a notebook (.ipynb), a Python module (.py), a project's zip (.zip), an Excel workbook (.xlsx or .xlsm) or a CSV file (.csv).",
    );
  });

  it('take no data files with a workbook, which holds its data', () => {
    expect(isWorkbook('book.xlsx') && isWorkbook('Book.xlsm') && !isWorkbook('book.csv')).toBe(true);
    expect(importFilesProblem([file('book.xlsx'), file('prices.csv')], { text: false })).toBe('A workbook takes no data files: it holds its data.');
  });

  it('take a CSV file alone, as its data, from the user or as text', () => {
    expect(isSheet('book.xlsx') && isSheet('Sales.CSV') && !isSheet('sales.ipynb')).toBe(true);
    expect(importFilesProblem([file('sales.csv')], { text: false })).toBeUndefined();
    expect(importFilesProblem([file('sales.csv')], { text: true })).toBeUndefined();
    expect(importSpecialist('Sales.CSV')?.id).toBe('spreadsheet');
    const alone = 'A CSV file imports alone, one at a time: for code that reads CSV files, pass the code first, then the CSV files as its data files.';
    expect(importFilesProblem([file('sales.csv'), file('prices.csv')], { text: false })).toBe(alone);
    expect(importFilesProblem([file('prices.csv'), file('sales.ipynb')], { text: true })).toBe(alone);
  });

  it("take a zip or a workbook only when the user picks it", () => {
    expect(importFilesProblem([file('project.zip')], { text: true })).toBe(
      "project.zip isn't a notebook (.ipynb), a Python module (.py) or a CSV file (.csv), the files whose text can be passed. For a project's zip or a workbook, pass null, and the user picks it.",
    );
    expect(importFilesProblem([file('book.xlsx')], { text: true })).toMatch(/pass null, and the user picks it/);
  });

  it("go in the workspace's data files under the code file's name, as a workbook's tables do", () => {
    expect(importDataPath('sales_report.ipynb', 'sales.csv')).toBe('sales_report/sales.csv');
    expect(importDataFolder('model.v2.py')).toBe('model.v2');
    expect(importDataFolder('Ventes été (2024).zip')).toBe('Ventes été _2024_');
    expect(importDataPath('a.py', 'prices "Q1".csv')).toBe('a/prices _Q1_.csv');
    expect(importDataFolder('...py')).toBe('import');
    expect(importDataPath('.ipynb', '"')).toBe('import/_');
  });

  it('are at most MAX_DATA_FILES data files, named without a folder, once each, and each at most MAX_FILE_BYTES', () => {
    const data = Array.from({ length: MAX_DATA_FILES + 1 }, (_, i) => file(`d${i}.csv`));
    expect(importFilesProblem([file('a.py'), ...data.slice(1)], { text: false })).toBeUndefined();
    expect(importFilesProblem([file('a.py'), ...data], { text: false })).toMatch(`at most ${MAX_DATA_FILES} data files`);
    expect(importFilesProblem([file('a.py'), file('data/x.csv')], { text: false })).toMatch(/can't be empty or hold a folder/);
    expect(importFilesProblem([file('a.py'), file(' ')], { text: false })).toMatch(/can't be empty/);
    expect(importFilesProblem([file('a.py'), file('x.csv'), file('x.csv')], { text: false })).toMatch(/Two files are named x\.csv/);
    expect(importFilesProblem([file('a.py', MAX_FILE_BYTES)], { text: false })).toBeUndefined();
    expect(importFilesProblem([file('a.py'), file('big.csv', MAX_FILE_BYTES + 1)], { text: false })).toMatch(/big\.csv is 20\.0 MB, over the 20 MB/);
  });

  it("go to the code file's specialist, which the instructions follow", () => {
    expect(importSpecialist('sales.IPYNB')?.id).toBe('notebook');
    expect(importSpecialist('model.py')?.id).toBe('python');
    expect(importSpecialist('project.zip')?.id).toBe('project');
    expect(importSpecialist('book.xlsx')?.id).toBe('spreadsheet');
    expect(importSpecialist('prices.json')).toBeUndefined();
    const titles = (markdown: string) => markdown.match(/^# .*/gm);
    const project = importCode.specialists.find((s) => s.id === 'project')!;
    expect(titles(importInstructions(project))).toEqual([
      '# Importing code in an AI client',
      '# Build guide',
      '# Importing a project',
      '# Importing a notebook',
      '# Importing a Python module',
      '# Importing a spreadsheet',
      '# Importing code',
    ]);
    const notebook = importSpecialist('a.ipynb')!;
    expect(importInstructions(notebook)).toBe(followed(instructionsMarkdown(['import-client', 'build-guide', 'import-notebook', 'import'])));
    // A project's, with only the specialists its files go to, in their order
    expect(titles(importInstructions(project, [], ['spreadsheet', 'notebook']))).toEqual([
      '# Importing code in an AI client', '# Build guide', '# Importing a project', '# Importing a notebook', '# Importing a spreadsheet', '# Importing code',
    ]);
    expect(titles(importInstructions(project, [], []))).toEqual(['# Importing code in an AI client', '# Build guide', '# Importing a project', '# Importing code']);
    // A specialist that hands nothing on takes none
    expect(importInstructions(notebook, [], ['python'])).toBe(importInstructions(notebook));
    // All of it reaches the model
    expect(importInstructions(project).length).toBeLessThan(80_000);
  });

  it("have the model build from the build guide, with no read_instructions call first, and read a full section only where the guide sends it", () => {
    for (const specialist of importCode.specialists) {
      const instructions = importInstructions(specialist, APP_VARIANTS);
      const [title, , first] = instructions.split('\n');
      expect(title).toBe('# Importing code in an AI client');
      expect(first).toContain(`build from it, with no ${READ_INSTRUCTIONS} call first. Call ${READ_INSTRUCTIONS} only for a section the guide sends you to, for what it leaves out.`);
      expect(instructions).not.toContain(`Before anything else, call ${READ_INSTRUCTIONS}`);
    }
  });

  it(`give a build guide of at most ${MAX_GUIDE_CHARS} characters, whatever the variants, which names the section read_instructions gives for each thing it leaves out`, () => {
    const guide = importCode.mcp.instructions.find(({ id }) => id === 'build-guide')!;
    for (const variants of [[], APP_VARIANTS]) {
      expect(sectionMarkdown(sectionIn(guide, variants)).length).toBeLessThanOrEqual(MAX_GUIDE_CHARS);
    }
    // Its first paragraph names every section the endpoint's read_instructions gives, and no other
    const [first] = guide.markdown;
    expect(first).toContain(`${READ_INSTRUCTIONS} gives a full section for what it leaves out`);
    const named = [...first!.matchAll(/`([a-z-]+)`/g)].map(([, id]) => id);
    expect([...named].sort()).toEqual([...ENDPOINT_SECTIONS].sort());
    // Its parts: the brick format, the data shapes, the dagboard with one worked example, and the common widgets
    expect(guide.markdown.filter((line) => line.startsWith('## '))).toEqual(['## Bricks', '## Data shapes', '## Dagboard', '## Widgets']);
    expect(guide.markdown.filter((line) => line === '```json')).toHaveLength(1);
    // A client saves a tool's answer of over 50,000 characters to a file, so read_instructions' every chat section comes back shorter
    const chat = instructionSections.slice(1).map(({ id }) => id);
    expect(clientInstructions(chat, APP_VARIANTS).length).toBeLessThan(44_000);
  });

  it("say that save_dagboard saves over a dagboard of its name here, so the import's dagboard goes under a name the user's workspace doesn't have", () => {
    const instructions = importInstructions(importSpecialist('sales.ipynb')!);
    // The section every import shares promises a refusal that only the app's own conversion and multi-user's make
    expect(instructions).toMatch(/save_dagboard refuses it/);
    const client = instructions.slice(0, instructions.indexOf('\n# ', 1));
    expect(client).toMatch(/Importing code says save_dagboard refuses a name the user's workspace already has\. Here it doesn't/);
    expect(client).toContain("save the import's dagboard under a name that start_import's `dagboards` list, the names of the user's dagboards, doesn't have");
    expect(client).toContain("Call list_dagboards before you first save it only when start_import's `notes` say that list is left out or cut short.");
  });

  it("say to use start_import's runtimes, dagboards and widgets in place of looking them up, and to call those tools only for what it leaves out", () => {
    for (const specialist of importCode.specialists) {
      const instructions = importInstructions(specialist, APP_VARIANTS);
      const client = instructions.slice(0, instructions.indexOf('\n# ', 1));
      expect(client, specialist.id).toContain(
        "start_import's output also gives `runtimes`, `dagboards` and `widgets`: use them in place of calling list_runtime_environments, list_dagboards and widget_catalog, wherever a section says to call those. Call them only for what the output leaves out: what its `notes` name, and widget_catalog for any other widget.",
      );
    }
  });
});

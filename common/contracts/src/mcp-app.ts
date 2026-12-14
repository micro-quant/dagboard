// dagboard.ai's MCP app: the single-user app in an AI client's frame. Its
// server, which the user runs on their own machine (singleuser/mcp), holds no data, so it
// answers each tool call at once, and the client renders the app's UI resource, where the app
// runs the call's AI operation (contracts/ai) on the workspace in the user's browser. The window
// runs it with the single-user Operations method over the postMessage RPC (rpc.ts), which
// backend-worker calls and the monoserver serves, as Bundles' methods have no gateway method and no
// proto. The server and the app share the resource's URI, its MIME type and what the server's
// answer tells the app, so both ends are here.
//
// The app also imports code there: start_import hands it the import's files,
// which it keeps for the import's other operations, and puts their data files in the workspace's,
// where bricks read them, and the client's model coordinates the import. It makes the user's own
// Input and Viz Bricks too, and the endpoint itself answers read_instructions, which gives
// the model the sections it follows to write bricks and dagboards.
import {
  addedOperations, createWidgets, features, importCode, instructionSections, instructionsMarkdown, mcpOperations, operationIn, operations,
  type Feature, type JsonSchema, type Operation, type Specialist,
} from './ai.ts';
import { MAX_DATA_FILES, MAX_FILE_BYTES, TABLE_EXTENSIONS, WORKBOOK_EXTENSIONS } from './code-import.ts';

export { RUN_OPERATION, type ImportBuilt, type MadeByOperation, type RunOperationRequest, type RunOperationResult } from './operations.ts';

/**
 * The operation that the endpoint answers itself, from the build, with no app: the sections the
 * client's model follows to write bricks and dagboards, which it reads once in a conversation.
 */
export const READ_INSTRUCTIONS = 'read_instructions';

/**
 * The chat's operation that only an MCP endpoint offers, which the app runs: the bricks whose name
 * or docstring holds every word of a query, each in brief, so the client's model finds a brick
 * without reading every brick's metadata. The single-user edition's own chat offers it too.
 */
export const SEARCH_FUNCTIONS = 'search_functions';

/**
 * The chat's operation that only an MCP endpoint offers, which the app runs: up to
 * MAX_BATCH_BRICKS bricks in one call, which the user confirms once, each created as
 * create_function creates one, so the client's model needn't call a tool per brick.
 */
export const CREATE_FUNCTIONS = 'create_functions';

/** The most bricks one create_functions call creates. */
export const MAX_BATCH_BRICKS = 6;

/**
 * The chat's operation that only an MCP endpoint offers, which the app runs: up to
 * MAX_BUILD_BRICKS bricks and a dagboard in one call, which the user confirms once. It creates the
 * bricks as create_function does, then computes the dagboard as compute_dag does and saves it as
 * save_dagboard does, when every node computes, so the client's model builds a dagboard in one call.
 */
export const BUILD_DAGBOARD = 'build_dagboard';

/** The most bricks one build_dagboard call creates. */
export const MAX_BUILD_BRICKS = 12;

/**
 * The sentence that ends the description of each of the import's operations that read its files,
 * over MCP: the app refuses them until start_import hands it the files, so the client's model calls
 * start_import first. The app's own conversion hands its specialists the files itself, so its
 * operations, as their files have them, don't say it.
 */
export const START_IMPORT_FIRST = 'Call start_import first, which hands the app the files.';

/**
 * The endpoint's tools that the app runs: the chat's operations, then the chat's operations that
 * only an MCP endpoint offers and the app runs, then those that an MCP app offers of each feature,
 * in the order of ai/index.json: the import's, each that reads its files ending with
 * START_IMPORT_FIRST, then create_widgets'.
 */
export const APP_OPERATIONS: readonly Operation<string>[] = [
  ...operations,
  ...mcpOperations.filter(({ name }) => name !== READ_INSTRUCTIONS),
  ...Object.values<Feature>(features).flatMap((feature) => feature.mcp?.operations ?? []).map((operation) =>
    importCode.operations.some(({ name }) => name === operation.name) ? { ...operation, description: `${operation.description} ${START_IMPORT_FIRST}` } : operation),
];


/**
 * The variants of the instructions and the operations' descriptions (ai/variants/) that the app's
 * operations need, by id: its compute_dag validates the dagboard first and computes nothing when a
 * node is bad, and save_dagboard's refusal gives the bad nodes, so its model proves a dagboard with
 * compute_dag and saves it, with no separate validate_dagboard step; and its dagboard operations
 * fill what the model leaves out of a dagboard (dagboard-fill.ts), so its model writes nodes without
 * their slots and widgets without the layout modes the engine derives; and its compute_dag keeps the
 * dagboard it computed by a draft, which its save_dagboard takes in place of the dagboard, so its
 * model needn't write out again a dagboard it computed and didn't change. The app's own assistant, its
 * conversions and the endpoint turn them on; every function here leaves them off unless it's given them.
 */
export const APP_VARIANTS: readonly string[] = ['compute_validates', 'engine_fills', 'save_by_draft'];

/**
 * The variant that has an MCP endpoint offer build_from_module, which builds a dagboard from one
 * Python module, and get_dagboard give such a dagboard back as its module. It's a prototype, which
 * an endpoint turns on beside APP_VARIANTS only when it's told to (OPT_IN_VARIANTS).
 */
export const ONE_FILE_BUILD = 'one_file_build';

/**
 * The operation that ONE_FILE_BUILD adds, which the app runs: one Python module of bricks and the
 * calls that make a dagboard, split into bricks and a dagboard without running it, then built as
 * build_dagboard builds them, with one confirmation.
 */
export const BUILD_FROM_MODULE = 'build_from_module';

/**
 * The variants that an endpoint turns on beside APP_VARIANTS only when it's told to, and the app's
 * own assistant and conversions never: prototypes, whose operations it then offers too. With none
 * turned on, the endpoint offers what it did without them.
 */
export const OPT_IN_VARIANTS: readonly string[] = [ONE_FILE_BUILD];

/**
 * The operations that OPT_IN_VARIANTS add, which the app runs when an endpoint that turned their
 * variant on calls them, with the fields the variants give them.
 */
export const OPT_IN_OPERATIONS: readonly Operation<string>[] = addedOperations([...APP_VARIANTS, ...OPT_IN_VARIANTS]);

/**
 * The sections the app's own assistant reads with read_instructions, by id, in order: every chat's
 * after "Using the operations", which its system prompt carries, then create_widgets' Input and Viz
 * Bricks.
 */
export const CLIENT_SECTIONS: readonly string[] = [...instructionSections.slice(1), ...createWidgets.instructions].map(({ id }) => id);

/**
 * The sections the endpoint's read_instructions gives, by id, in order: "Using the operations",
 * which the server's instructions, kept short, leave out, then CLIENT_SECTIONS.
 */
export const ENDPOINT_SECTIONS: readonly string[] = [instructionSections[0]!.id, ...CLIENT_SECTIONS];

/**
 * read_instructions' answer: the Markdown of `sections`, in the order given, each under its title,
 * or of every section of CLIENT_SECTIONS for null.
 * @param variants the variants whose changes the sections take, such as APP_VARIANTS; none when left out
 * @throws on no section, or one it doesn't give, naming those it does
 */
export function clientInstructions(sections: readonly string[] | null, variants: readonly string[] = []): string {
  return sectionsOf(CLIENT_SECTIONS, sections, variants);
}

/**
 * The endpoint's read_instructions' answer: as clientInstructions, of ENDPOINT_SECTIONS, so every
 * section for null opens with "Using the operations".
 * @param variants the variants whose changes the sections take, such as APP_VARIANTS; none when left out
 * @throws on no section, or one it doesn't give, naming those it does
 */
export function endpointInstructions(sections: readonly string[] | null, variants: readonly string[] = []): string {
  return sectionsOf(ENDPOINT_SECTIONS, sections, variants);
}

// The Markdown of `sections` of `given`, in the order asked, or of every one of `given` for null
function sectionsOf(given: readonly string[], sections: readonly string[] | null, variants: readonly string[]): string {
  if (sections?.length === 0) {
    throw new Error('sections names no section: pass null for every section');
  }
  const unknown = (sections ?? []).filter((id) => !given.includes(id));
  if (unknown.length > 0) {
    throw new Error(`there is no section ${unknown.join(', ')}. The sections are ${given.join(', ')}.`);
  }
  return instructionsMarkdown([...new Set(sections ?? given)], variants);
}

// The names of the operations each of OPT_IN_VARIANTS adds, by the variant's id
const OPT_IN_ADDED = new Map(OPT_IN_VARIANTS.map((id) => [id, addedOperations([id]).map(({ name }) => name)]));

// The names of the arguments each of OPT_IN_VARIANTS adds to an operation of APP_OPERATIONS, by
// the variant's id, then by the operation's name
const OPT_IN_ARGUMENTS = new Map(OPT_IN_VARIANTS.map((id) => [id, new Map(APP_OPERATIONS.flatMap((operation) => {
  const before = Object.keys(argumentsOf(operationIn(operation, APP_VARIANTS)));
  const added = Object.keys(argumentsOf(operationIn(operation, [...APP_VARIANTS, id]))).filter((key) => !before.includes(key));
  return added.length === 0 ? [] : [[operation.name, added] as const];
}))]));

function argumentsOf({ inputSchema }: Operation<string>): Record<string, unknown> {
  const properties = inputSchema.properties;
  return typeof properties === 'object' && properties !== null ? (properties as Record<string, unknown>) : {};
}

/**
 * read_instructions as the endpoint offers it: as its file has it, but that it gives
 * ENDPOINT_SECTIONS, "Using the operations" among them, and says that an import reads start_import's
 * build guide in their place.
 */
function endpointReadInstructions(): Operation<string> {
  const read = mcpOperations.find(({ name }) => name === READ_INSTRUCTIONS)!;
  const { sections } = read.inputSchema.properties as Record<string, JsonSchema & { items: JsonSchema }>;
  return {
    ...read,
    description:
      'Read how to use these tools and write bricks and dagboards here: the tools, Logic Bricks, Link Bricks that fetch outside data, ' +
      'dagboards and their layout, apps, and Input and Viz Bricks. Call it once in a conversation, before you make or change a brick or a dagboard, ' +
      'and follow what it says. Pass null for every section, or the ids of only those you need. An import doesn\'t need it first: start_import ' +
      'gives a build guide, which says when to read a section, and the import\'s instructions.',
    implementation:
      'No gateway call: the MCP endpoint answers it from the build, with no app. Return the Markdown of the sections named, in the order given, ' +
      'each under its title as a # heading, as instructionsMarkdown() joins them; for null, every chat section, operations first, since the ' +
      "server's instructions leave it out, then the create_widgets feature's widgets. Fail on a section id it doesn't give, naming those it does.",
    inputSchema: {
      ...read.inputSchema,
      properties: {
        sections: {
          ...sections,
          description:
            'null for every section, or the ids of those to read: operations for how to use the tools, bricks for Logic Bricks, link-bricks for ' +
            'Link Bricks, dagboards, layout, apps for a whole app from a request, and widgets for Input and Viz Bricks.',
          items: { ...sections!.items, enum: [...ENDPOINT_SECTIONS] },
        },
      },
    },
  };
}

/**
 * The endpoint's tools: read_instructions, which it answers itself, with ENDPOINT_SECTIONS, then
 * APP_OPERATIONS, which the app runs.
 */
export const ENDPOINT_OPERATIONS: readonly Operation<string>[] = [endpointReadInstructions(), ...APP_OPERATIONS];

/** The tool of APP_OPERATIONS with this name, or undefined: none of OPT_IN_OPERATIONS (appOperationIn). */
export function appOperation(name: string): Operation<string> | undefined {
  return APP_OPERATIONS.find((operation) => operation.name === name);
}

/**
 * The tool of APP_OPERATIONS with this name, or of OPT_IN_OPERATIONS when the endpoint that called
 * it turned on the variant that adds it, or undefined. A call of an operation whose variant is off
 * is none of the app's, as it was before the variant.
 * @param variants the OPT_IN_VARIANTS that the endpoint said it turned on
 */
export function appOperationIn(name: string, variants: readonly string[]): Operation<string> | undefined {
  return appOperation(name)
    ?? OPT_IN_OPERATIONS.find((operation) => operation.name === name && variants.some((id) => OPT_IN_ADDED.get(id)?.includes(name) === true));
}

/**
 * The model's arguments to the operation `name` as the app runs them: without those that a variant
 * of OPT_IN_VARIANTS adds to it, such as get_dagboard's as_module, unless the endpoint turned that
 * variant on, so the operation ignores them as it did before the variant.
 * @param variants the OPT_IN_VARIANTS that the endpoint said it turned on; none when left out
 */
export function appArguments(name: string, args: Record<string, unknown>, variants: readonly string[] = []): Record<string, unknown> {
  const off = OPT_IN_VARIANTS.filter((id) => !variants.includes(id)).flatMap((id) => OPT_IN_ARGUMENTS.get(id)?.get(name) ?? []);
  return off.some((key) => Object.hasOwn(args, key)) ? Object.fromEntries(Object.entries(args).filter(([key]) => !off.includes(key))) : args;
}

/** Of `variants`, those of OPT_IN_VARIANTS, once each, in OPT_IN_VARIANTS' order; [] for anything that isn't a list. */
export function optInVariants(variants: unknown): string[] {
  return Array.isArray(variants) ? OPT_IN_VARIANTS.filter((id) => variants.includes(id)) : [];
}

/**
 * The operation that starts an import, which the app runs with the files the user picks there, or
 * the model passes: the monoserver puts their data files in the workspace's and answers, and the
 * app keeps the files for the import's other operations.
 */
export const START_IMPORT = 'start_import';

/** The import's operations that read its files, to which the app sends the files it keeps. */
export const IMPORT_FILE_OPERATIONS: readonly string[] = importCode.mcp.operations.map(({ name }) => name).filter((name) => name !== START_IMPORT);

/** The operations whose results withhold a workbook's or a CSV file's rows from the model while its import is kept, as the app's own import does. */
export const WITHHOLDING_OPERATIONS: readonly string[] = ['call_function', 'compute_dag'];

/**
 * The import's operations that put data files in the workspace's, each in place of any at its path:
 * start_import the data files the user picks, or confirms, analyze_project the data files that a
 * project's code reads, unpacked from its zip, and analyze_sheet a workbook's tables, which the
 * user's pick of the zip or the workbook covers.
 */
export const DATA_FILE_WRITES: readonly string[] = [START_IMPORT, 'analyze_project', 'analyze_sheet'];

/** Whether `operation` leaves the workspace as it is, as MCP's readOnlyHint says: neither a write nor one of DATA_FILE_WRITES. */
export function readOnlyInApp({ name, writes }: Pick<Operation<string>, 'name' | 'writes'>): boolean {
  return !writes && !DATA_FILE_WRITES.includes(name);
}

/**
 * Whether the user confirms `operation` in the app before it runs: a write, apart from
 * import_bundle, which saves nothing there, since the user confirmed each of its bricks and its
 * dagboard as they were saved.
 */
export function confirmedInApp({ name, writes }: Pick<Operation<string>, 'name' | 'writes'>): boolean {
  return writes && name !== 'import_bundle';
}

/**
 * The code files an import in the app takes: a notebook, a Python module, a project's zip, an
 * Excel workbook, or a CSV file alone, which imports as a workbook with one table.
 */
export const APP_CODE_EXTENSIONS: readonly string[] = ['.ipynb', '.py', '.zip', ...WORKBOOK_EXTENSIONS, ...TABLE_EXTENSIONS];

/** The code files the model may pass as text, which a zip or a workbook isn't, and a CSV file is. */
export const TEXT_CODE_EXTENSIONS: readonly string[] = ['.ipynb', '.py', ...TABLE_EXTENSIONS];

const endsIn = (name: string, extensions: readonly string[]) => extensions.some((extension) => name.toLowerCase().endsWith(extension));

/** Whether the code file named is a workbook, which holds its data, so its import takes no data files. */
export const isWorkbook = (name: string): boolean => endsIn(name, WORKBOOK_EXTENSIONS);

/**
 * Whether the code file named is a workbook, or a CSV file, which is its data: its import takes no
 * data files, and withholds its rows from the model.
 */
export const isSheet = (name: string): boolean => isWorkbook(name) || endsIn(name, TABLE_EXTENSIONS);

// Characters a data file's path keeps, as bridge-core names a workbook's tables (sheet.py's SAFE_NAME)
const UNSAFE = /[^\p{L}\p{N}\p{M}_ .-]+/gu;
const safe = (name: string, otherwise: string) => name.replace(UNSAFE, '_').replace(/^[ .]+|[ .]+$/g, '') || otherwise;

/**
 * The folder of the workspace's data files that an import's data files go in: the code file's
 * name without its extension, as a workbook's tables go under its name, such as `sales_report`.
 */
export function importDataFolder(codeName: string): string {
  const dot = codeName.lastIndexOf('.');
  return safe(dot >= 0 ? codeName.slice(0, dot) : codeName, 'import');
}

/** Where a data file of the import of `codeName` goes in the workspace's data files, such as `sales_report/sales.csv`. */
export const importDataPath = (codeName: string, dataName: string): string => `${importDataFolder(codeName)}/${safe(dataName, 'data')}`;

/**
 * Why `files` can't be an import's, or undefined when they can: the code file first, then at most
 * MAX_DATA_FILES data files, none for a workbook or a CSV file, each named without a folder, every
 * name unique, and each at most MAX_FILE_BYTES. `text` is whether the model passed them as text,
 * which can't hold a zip or a workbook.
 */
export function importFilesProblem(files: readonly { name: string; size: number }[], { text }: { text: boolean }): string | undefined {
  const [code, ...data] = files;
  if (code === undefined) {
    return 'An import takes the code file first, then the data files it reads.';
  }
  const kinds = text ? TEXT_CODE_EXTENSIONS : APP_CODE_EXTENSIONS;
  if (!endsIn(code.name, kinds)) {
    return text
      ? `${code.name} isn't a notebook (.ipynb), a Python module (.py) or a CSV file (.csv), the files whose text can be passed. For a project's zip or a workbook, pass null, and the user picks it.`
      : `${code.name} isn't a notebook (.ipynb), a Python module (.py), a project's zip (.zip), an Excel workbook (.xlsx or .xlsm) or a CSV file (.csv).`;
  }
  if (isSheet(code.name) && data.length > 0) {
    return isWorkbook(code.name)
      ? 'A workbook takes no data files: it holds its data.'
      : 'A CSV file imports alone, one at a time: for code that reads CSV files, pass the code first, then the CSV files as its data files.';
  }
  if (data.length > MAX_DATA_FILES) {
    return `An import takes at most ${MAX_DATA_FILES} data files, not ${data.length}.`;
  }
  const names = new Set<string>();
  for (const { name, size } of files) {
    if (name.trim() === '' || /[/\\]/.test(name)) {
      return `A file's name can't be empty or hold a folder: ${JSON.stringify(name)}.`;
    }
    if (names.has(name)) {
      return `Two files are named ${name}.`;
    }
    names.add(name);
    if (size > MAX_FILE_BYTES) {
      return `${name} is ${(size / 2 ** 20).toFixed(1)} MB, over the ${MAX_FILE_BYTES / 2 ** 20} MB a file can be.`;
    }
  }
  return undefined;
}

/** The import's specialist for a code file of APP_CODE_EXTENSIONS, by its name's extension, or undefined. */
export function importSpecialist(codeName: string): Specialist | undefined {
  return endsIn(codeName, APP_CODE_EXTENSIONS) ? importCode.specialists.find(({ extensions }) => endsIn(codeName, extensions)) : undefined;
}

/**
 * The instructions for importing a code file through the app, which start_import gives the model,
 * since a client's model reads no resource by itself: the import's own sections only, the MCP
 * sections, the build guide among them, then the specialist's section and those of the specialists
 * it hands files on to, then the coordinator's. Every chat's sections, which the app's own
 * conversion gives with these, stay out: the build guide gives Bricks, Dagboards, Layout and Apps
 * in brief, at most MAX_GUIDE_CHARS, and says which full section read_instructions gives for what it
 * leaves out. The parts the client's model skips, since it does the coordinator's and each
 * specialist's work itself, stay out too (CLIENT_SKIPS). That keeps the answer short enough for a
 * client to show it whole, with the lookups start_import gives, even for a project that holds every
 * kind of file, where a client saves a longer one to a file the model must read back.
 * @param variants the variants whose changes the sections take, such as APP_VARIANTS; none when left out
 * @param handedOn the specialists, by id, that the files are handed on to, of those the specialist
 * hands files to, such as only notebook for a project of notebooks; every one when left out
 */
export function importInstructions(specialist: Specialist, variants: readonly string[] = [], handedOn?: readonly string[]): string {
  const handed = importCode.specialists.filter(({ id }) => specialist.specialists.includes(id) && (handedOn === undefined || handedOn.includes(id)));
  const ids = [
    ...importCode.mcp.instructions.map(({ id }) => id),
    specialist.section.id,
    ...handed.map(({ section }) => section.id),
    ...importCode.instructions.map(({ id }) => id),
  ];
  return ids.map((id) => without(instructionsMarkdown([id], variants), CLIENT_SKIPS[id])).join('\n');
}

/**
 * The part of each import section, by its `##` heading, that a client's model skips, as
 * import-client says, since it coordinates the import and does each specialist's work itself:
 * Importing code's hand-off to a specialist, and each specialist's answer to the coordinator.
 */
export const CLIENT_SKIPS: Readonly<Record<string, string>> = Object.fromEntries([
  ...importCode.instructions.map(({ id }) => [id, '## 1. Hand the code to its specialist']),
  ...importCode.specialists.map(({ section }) => [section.id, '## Answer']),
]);

// A section's Markdown without the part under `heading`, through the line before the next `##`
// heading or the end; a heading the section doesn't have is an error, so a renamed one fails here
// rather than leave the part in
function without(markdown: string, heading: string | undefined): string {
  if (heading === undefined) {
    return markdown;
  }
  const lines = markdown.split('\n');
  const start = lines.indexOf(heading);
  if (start < 0) {
    throw new Error(`The import's instructions have no ${heading} to leave out.`);
  }
  const next = lines.findIndex((line, i) => i > start && line.startsWith('## '));
  if (next >= 0) {
    // Its lines, through the blank line before the next part
    return [...lines.slice(0, start), ...lines.slice(next)].join('\n');
  }
  // The last part: its lines and the blank line before it, keeping the section's closing newline
  return [...lines.slice(0, lines[start - 1] === '' ? start - 1 : start), ''].join('\n');
}

/** The longest build guide that start_import gives, as its section's Markdown, in characters. */
export const MAX_GUIDE_CHARS = 4000;

/**
 * The longest analysis that start_import gives, in characters: the code file's analysis in brief,
 * whose last line names the tools that give the rest.
 */
export const MAX_ANALYSIS_CHARS = 4000;

/** The UI resource that renders the app, which every tool of the endpoint names in `_meta.ui.resourceUri`. */
export const APP_RESOURCE_URI = 'ui://dagboard.ai/app';

/** The MIME type of an MCP Apps UI resource. */
export const APP_RESOURCE_MIME_TYPE = 'text/html;profile=mcp-app';

/** The revision of the MCP Apps extension that the app and the endpoint speak. */
export const MCP_APPS_PROTOCOL_VERSION = '2026-01-26';

/** Where the app's build writes the frame's entry, under the app's base: fixed names, since a client may keep the page across releases. */
export const APP_ENTRY = 'mcp-app/app.js';

/** The entry's CSS, beside it. */
export const APP_STYLES = 'mcp-app/app.css';

/** The element the entry renders the app in. */
export const APP_ROOT_ID = 'root';

/**
 * jsDelivr's origin, where a release built to take Pyodide's own files from jsDelivr fetches its
 * core, standard library and packages. In an AI client's frame there's no Service Worker, so the
 * page fetches them itself, and the frame's policy must let it call this origin beside the app's.
 */
export const PYODIDE_CDN_ORIGIN = 'https://cdn.jsdelivr.net';

const escapeAttribute = (text: string): string => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/**
 * The UI resource's page: the entry and its CSS from the app's files at `appBase`, such as
 * `https://dagboard.ai/`. The client's frame policy allows no `<base>` but its own, so the URLs
 * are absolute, and the app finds the rest of its files from the entry's URL.
 */
export function appResourceHtml(appBase: string): string {
  const url = (file: string) => escapeAttribute(new URL(file, appBase).href);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>dagboard.ai</title>
    <link rel="stylesheet" href="${url(APP_STYLES)}" />
    <script type="module" src="${url(APP_ENTRY)}"></script>
  </head>
  <body>
    <div id="${APP_ROOT_ID}"></div>
  </body>
</html>
`;
}

/**
 * The endpoint's answer to a tool call, as its structuredContent, which hosts give the app and keep
 * out of the model's context: the operation the app is to run, for a host whose context doesn't
 * say which tool it rendered the app for, and an id that's new for each answer. A client that shows
 * the conversation again replays the call with the same answer, so the app runs a call only once.
 */
export interface EndpointAnswer {
  operation: string;
  call: string;
  /**
   * For a client that didn't say it shows apps: that nothing ran if no app shows, and where the
   * app is. Some, such as Claude Code, give the model the structuredContent in place of the text.
   */
  note?: string;
  /**
   * Whether the call already ran in the user's own app tab, through the local server's relay
   * (mcp-relay.ts): a frame the client shows for it runs nothing.
   */
  ranInTab?: boolean;
  /**
   * For a call that ran in the tab, what the model gets, as in the answer's text, for a client that
   * gives the model this in place of the text, when that text isn't a JSON object or array, such as
   * an error's message. When it is one, it's in `outputJson` instead (`ranInTabAnswer`).
   */
  output?: string;
  /**
   * For a call that ran in the tab whose text is a JSON object or array, as most operations' outputs
   * are: that output, parsed, with the same keys, order and values. Such a client then shows it once,
   * as JSON, rather than as a string in which every quote is escaped.
   */
  outputJson?: Record<string, unknown> | unknown[];
  /**
   * The variants of OPT_IN_VARIANTS that the endpoint turned on, whose operations and arguments the
   * app then runs; absent for none, when the app runs neither (appOperation, appArguments).
   */
  variants?: string[];
}

// A key that a JavaScript object puts first, in numeric order, whatever its place in the text
const INDEX_KEY = /^(?:0|[1-9]\d{0,9})$/;
const MAX_INDEX = 2 ** 32 - 2;

/**
 * `text` parsed, when it's a JSON object or array that comes back as the same JSON once parsed:
 * none of its numbers is past what a number holds, none of its integers past what it holds exactly,
 * and none of its objects has a key such as "2", which a parsed object moves to its front.
 * Otherwise undefined, and the text stays as it is.
 */
function jsonOutput(text: string): Record<string, unknown> | unknown[] | undefined {
  const start = text.trimStart()[0];
  if (start !== '{' && start !== '[') {
    return undefined;
  }
  let exact = true;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text, function (this: unknown, key: string, value: unknown) {
      if (typeof value === 'number' && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) {
        exact = false;
      } else if (!Array.isArray(this) && INDEX_KEY.test(key) && Number(key) <= MAX_INDEX) {
        exact = false;
      }
      return value;
    });
  } catch {
    return undefined;
  }
  return exact && typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown> | unknown[]) : undefined;
}

/**
 * The structuredContent of the answer to a call that ran in the user's tab, whose text, what the
 * model gets, is `text`: a JSON object or array goes in `outputJson` as it is, and any other text
 * in `output`, so a client that gives the model this in place of the text shows the output once.
 */
export function ranInTabAnswer(operation: string, call: string, text: string): EndpointAnswer {
  const json = jsonOutput(text);
  return { operation, call, ranInTab: true, ...(json === undefined ? { output: text } : { outputJson: json }) };
}

/** The answer's parts that `structured` has, or undefined when it has no operation. */
export function readAnswer(structured: unknown): { operation: string; call?: string; ranInTab?: boolean; variants?: string[] } | undefined {
  if (typeof structured !== 'object' || structured === null) {
    return undefined;
  }
  const { operation, call, ranInTab, variants } = structured as Partial<EndpointAnswer>;
  if (typeof operation !== 'string' || operation === '') {
    return undefined;
  }
  const turnedOn = optInVariants(variants);
  return {
    operation, ...(typeof call === 'string' && call !== '' && { call }), ...(ranInTab === true && { ranInTab }), ...(turnedOn.length > 0 && { variants: turnedOn }),
  };
}

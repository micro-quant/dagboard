// The conversion of a notebook, a Python module, an Excel workbook or a CSV file alone into a
// dagboard for the user to review: the import_code feature
// (@microquant/contracts/ai), run by the assistant with the user's own key. A coordinating agent
// hands the code to the specialist for its kind, a child loop with its own context and section,
// which splits it and writes and checks its bricks. The coordinator then builds the dagboard,
// checks it, and ends with import_bundle. The operations run on a draft of the workspace, so
// nothing is saved until the user imports the bundle, and the analyser reads the files without
// running them. A workbook's tables go in the draft as data files, which its bricks read, and
// the model gets only their first rows. Of every brick's results, whatever the code, it gets only
// each column's first rows too (withhold.ts, which the operations apply). A CSV file alone
// goes to the spreadsheet specialist, which reads it as a workbook with one table, and is withheld
// as one. read_code reads no file in either, so the model can't read a table whole. The model
// turns of the coordinator and the specialists come out of one budget.
//
// A project uploaded as a zip goes to the project specialist, which hands its entry
// points on to the notebook and Python module specialists, and its workbooks to the spreadsheet
// specialist, each in a context of its own. Every agent names a file of the zip
// `<zip>/<path>`, which the analyser reads from the zip as it is.
// The data files that the project's code reads go in the draft once analyze_project has read it,
// where its overview names them, `<project>/<path>`, and its bricks read them there, so read_code
// gives only the first lines of a large data file of the zip, as of a data file the user added.
// A project in a GitHub repo comes as such a zip, of its files at a commit (repo.ts), and
// the first message and the result name the repo and the commit.

import {
  importCode, instructionSections, instructionsMarkdown, operationIn, operations as aiOperations, sectionIn, SPECIALIST_TOOL, specialistTool, type Operation,
  type Specialist,
} from '@microquant/contracts/ai';
import { storedArgs } from '@microquant/contracts/ai-refs';
import type { AiSpend } from '@microquant/contracts/assistant';
import {
  TABLE_EXTENSIONS, WORKBOOK_EXTENSIONS, type ConvertCodeOperation, type ConvertCodeReport, type ConvertCodeResult, type ConvertedRepo, type ImportFile,
} from '@microquant/contracts/code-import';
import { APP_VARIANTS } from '@microquant/contracts/mcp-app';
import { textOf, type Engine, type EngineMessage, type EngineTool } from '../assistant/engine.ts';
import { instructionsIn } from '../assistant/service.ts';
import { runToolLoop, StopLoop, ToolsFailed, Turns, type ToolOutcome } from '../assistant/loop.ts';
import type { Meter } from '../assistant/meter.ts';
import { Operations, resourceId, UnknownOperation, type OperationGateway } from '../assistant/operations.ts';
import { checkImport, ImportFiles, inReview, objectOf, sizeOf, stringOf, type Args, type CodeAnalyser } from './import-files.ts';
import { loadersOf, tablesOf, type AnalysedTable } from './loaders.ts';
import { inputsOf, skeletonOf, type LoaderBrick, type Skeleton } from './skeleton.ts';
import { messageOf } from '../errors.ts';

export type { CodeAnalyser } from './import-files.ts';

/**
 * What a conversion has done that a later attempt at the same conversion, in the same draft, can
 * build on rather than pay for again: the bricks it wrote and checked, and the specialists' answers
 * to the coordinator.
 */
export interface ConversionProgress {
  /** The bricks written, by function id. */
  bricks: string[];
  /** Each specialist's answer to the coordinator, with the file it was handed. */
  answers: { specialist: string; file: string; answer: string }[];
}

/** A data file to put in the draft, by its path in the workspace's data files. */
export interface ConversionDataFile {
  path: string;
  bytes: Uint8Array;
}

const ROOT_ORG = '_root';
const DAGBOARD = 'mq.dagboard.Dagboard';
const COORDINATOR = 'coordinator';
const WHO = 'The conversion';
// The largest data file the user added that a brick copies whole, as the specialists' Data files
// says: a larger one is read by URL, so the model needs only its first lines, for its columns and
// the shape of its rows. read_code's answers stay in every later call of the agent that read them,
// so a whole large file would be sent again with each.
export const COPIED_DATA_BYTES = 16 * 1024;
const DATA_PREVIEW_CHARS = 4000;
// A data file of a project's zip is in the draft's data files, where analyze_project names it, so
// one larger than COPIED_DATA_BYTES gets the same first lines. Its name ends as the project
// analyser's data files' do (bridge-core's projectfiles.py).
const PROJECT_DATA_EXTENSIONS = [
  '.csv', '.tsv', '.json', '.jsonl', '.ndjson', '.parquet', '.feather', '.arrow', '.xlsx', '.xlsm', '.xls',
  '.ods', '.h5', '.hdf5', '.pkl', '.pickle', '.npy', '.npz', '.sqlite', '.db', '.dat', '.xml', '.geojson',
];
// Why read_code gives a data file's first lines, after its size
const ADDED_DATA_NOTE = 'more than a brick copies, so only its first lines are given: its brick reads it by URL, as Data files says.';
const PROJECT_DATA_NOTE =
  "so only its first lines are given, for its columns and the shape of its rows: a brick reads it from the workspace's data files, at the dataFile analyze_project gives it.";

// Each agent gets only the instruction sections and the operations that its own work uses, since
// every model call resends them all, and a conversion makes many calls. The coordinator builds the
// dagboard from the specialists' bricks, so it gets every chat section but Link Bricks, which is for
// writing API clients, a specialist's work. A specialist writes and checks bricks from one kind of
// file, so it gets the sections on bricks, and of the sections on dagboards and apps only the parts
// that its own section points to: the reuse ladder, and the data shapes that its bricks return for
// the widgets. It gets the operations that read its kind of file, those that write and check
// bricks, and none that read or check dagboards. Every agent gets the sections and the operations'
// descriptions as the app's variants change them (APP_VARIANTS), as the chat does.
const CHAT_SECTIONS = instructionSections.map(({ id }) => id);
const COORDINATOR_INSTRUCTIONS = instructionsMarkdown(
  [...CHAT_SECTIONS.filter((id) => id !== 'link-bricks'), ...importCode.instructions.map(({ id }) => id)], APP_VARIANTS,
);
// What the user reads of the agents' answers, in the app's language
const READ = "your answers, and the report's summary and notes";

// The parts of other sections that the notebook, Python module and spreadsheet specialists'
// sections point to, by the section's id and the part's heading
const SPECIALIST_PARTS: readonly (readonly [string, string])[] = [
  ['apps', '## 3. Plan the DAG with the reuse ladder'],
  ['dagboards', '### Data shapes widgets need'],
];
// The operations that write and check bricks
const BRICK_OPERATIONS = ['list_runtime_environments', 'list_functions', 'get_function', 'create_function', 'validate_function_syntax', 'call_function'];

interface Role {
  /** The chat sections it gets whole, by id. */
  sections: readonly string[];
  /** The parts of other sections it gets, by section id and heading. */
  parts: readonly (readonly [string, string])[];
  /** Its operations, by name, besides any hand-off to its own specialists. */
  operations: readonly string[];
}

const ROLES: Readonly<Record<string, Role>> = {
  notebook: {
    sections: ['operations', 'bricks', 'link-bricks'], parts: SPECIALIST_PARTS, operations: [...BRICK_OPERATIONS, 'probe_url', 'analyze_code', 'read_code'],
  },
  python: {
    sections: ['operations', 'bricks', 'link-bricks'], parts: SPECIALIST_PARTS, operations: [...BRICK_OPERATIONS, 'probe_url', 'analyze_code', 'read_code'],
  },
  spreadsheet: {
    // read_code reads the project's code that reads a project's workbook
    sections: ['operations', 'bricks'], parts: SPECIALIST_PARTS, operations: [...BRICK_OPERATIONS, 'analyze_sheet', 'read_sheet', 'read_code'],
  },
  project: {
    // It hands the files on, and writes a brick only to join two hand-offs' results
    sections: ['operations', 'bricks'], parts: [], operations: [...BRICK_OPERATIONS, 'analyze_project', 'read_code', 'analyze_code', 'analyze_sheet', 'read_sheet'],
  },
};

const toolOf = ({ name, description, inputSchema }: Operation<string>): EngineTool => ({ name, description, inputSchema });
const ALL_OPERATIONS: readonly Operation<string>[] = [...aiOperations, ...importCode.operations].map((operation) => operationIn(operation, APP_VARIANTS));
// The coordinator has every operation, the feature's among them, but probe_url, and the hand-off
const COORDINATOR_TOOLS: readonly EngineTool[] = [...ALL_OPERATIONS.filter(({ name }) => name !== 'probe_url').map(toolOf), specialistTool(importCode)];

// A specialist's role: a specialist this file doesn't know yet gets every chat section, and the
// operations that don't write, and create_function
function roleOf(specialist: Specialist): Role {
  return ROLES[specialist.id] ?? {
    sections: CHAT_SECTIONS, parts: [], operations: ALL_OPERATIONS.filter(({ name, writes }) => !writes || name === 'create_function').map(({ name }) => name),
  };
}

// A specialist's operations, in the order of every operation, and the hand-off to its own
// specialists, for one that hands files on in turn, as the project specialist does
function toolsOf(specialist: Specialist): readonly EngineTool[] {
  const { operations } = roleOf(specialist);
  const tools = ALL_OPERATIONS.filter(({ name }) => operations.includes(name)).map(toolOf);
  return specialist.specialists.length === 0 ? tools : [...tools, specialistTool(importCode, specialist)];
}

// A specialist's instructions: its chat sections, the parts of others, then its own section
function specialistInstructions(specialist: Specialist): string {
  const { sections, parts } = roleOf(specialist);
  return [
    instructionsMarkdown(sections, APP_VARIANTS),
    ...parts.map(([id, heading]) => partOf(id, heading)),
    instructionsMarkdown([specialist.section.id], APP_VARIANTS),
  ].join('\n');
}

// One part of a chat section, from its heading to the next heading at its level or above, under
// the section's title and the part's, such as "# Apps: Plan the DAG with the reuse ladder"
function partOf(id: string, heading: string): string {
  const found = instructionSections.find((s) => s.id === id);
  const section = found && sectionIn(found, APP_VARIANTS);
  const start = section?.markdown.indexOf(heading) ?? -1;
  if (section === undefined || start < 0) {
    throw new Error(`no part ${heading} in the instruction section ${id}`);
  }
  const level = heading.indexOf(' ');
  // A line in a code block, such as a Python comment, is never a heading
  let fenced = false;
  const length = section.markdown.slice(start + 1).findIndex((line) => {
    if (line.trimStart().startsWith('```')) {
      fenced = !fenced;
    }
    return !fenced && /^#+ /.test(line) && line.indexOf(' ') <= level;
  });
  const lines = section.markdown.slice(start + 1, length < 0 ? undefined : start + 1 + length);
  return `# ${section.title}: ${heading.slice(level + 1).replace(/^\d+\. /, '')}\n\n${lines.join('\n')}\n`;
}

// Every model call sends the whole conversation again, and the vendor's cache serves what came
// back unchanged at a twentieth of the input price. So no old tool result is cleared: a cleared
// result changes the conversation from that point on, which the next call then pays to cache
// again, and an agent past a clearing threshold would clear one more result, and pay again, at
// nearly every call. What keeps the conversation small is that no answer is large: brick lists
// are brief (briefList), and reads already in the conversation aren't sent again.

// The specialists write and check the bricks at medium effort: the model's own, on the everyday
// model, has it think at length before each answer, which costs more than the bricks themselves
const SPECIALIST_EFFORT = 'medium';
// The most of a brick's docstring that a brick list gives: get_function gives the rest
const LIST_DOC_CHARS = 160;

// Every specialist's instructions, so a missing part fails as the module loads, in the tests too
const SPECIALIST_INSTRUCTIONS = new Map(importCode.specialists.map((specialist) => [specialist.id, specialistInstructions(specialist)]));

/**
 * What every call of an agent sends before its conversation, in characters: its instructions and
 * its tools, for the coordinator, or for the specialist of that id. Estimates price a conversion
 * from it (estimate.ts).
 */
export function promptChars(agent: string): number {
  const specialist = importCode.specialists.find(({ id }) => id === agent);
  if (specialist === undefined) {
    return COORDINATOR_INSTRUCTIONS.length + JSON.stringify(COORDINATOR_TOOLS).length;
  }
  const instructions = SPECIALIST_INSTRUCTIONS.get(specialist.id) ?? specialistInstructions(specialist);
  return instructions.length + JSON.stringify(toolsOf(specialist)).length;
}

export interface ConversionOptions {
  engine: Engine;
  /** The draft's router, where the operations run. */
  draft: OperationGateway;
  /** One of the draft's dagboards, by its object id, as a bundle with the temporary bricks it uses. */
  exportDagboard(objectId: string): Promise<Uint8Array>;
  /** Puts data files in the draft, replacing any at their paths. */
  writeData(files: ConversionDataFile[]): Promise<void>;
  /** Reads the files. Without it, analyze_code, read_code, analyze_project and the sheet operations fail, saying why. */
  analyser?: CodeAnalyser;
  code: ImportFile;
  /** The repo that `code`, a project's zip, holds the files of, with how many of them it left out (repo.ts). */
  repo?: { source: ConvertedRepo; leftOut: number };
  data: readonly ImportFile[];
  /** The user's prompt, or empty. */
  prompt: string;
  /** The app's language, which the answers and the report are written in. Default: English. */
  language?: string | undefined;
  /** The most model turns, the coordinator's and the specialists' together. */
  maxTurns: number;
  /** Counts what the model calls spend, the coordinator's and the specialists' together, and stops the conversion at its limit. Default: none. */
  meter?: Meter;
  /**
   * The engine that the specialists, which write and check the bricks, call in place of `engine`,
   * such as a cheaper model's, with its meter, which adds to `meter`. Default: `engine` and `meter`.
   */
  writer?: { engine: Engine; meter?: Meter };
  /** What an earlier attempt at this conversion did in the same draft, which this one builds on. Default: nothing. */
  earlier?: ConversionProgress;
  /** Hears of what the conversion has done each time it has written a brick or a specialist has answered. */
  onProgress?(progress: ConversionProgress): void;
  /** Hears of each operation once it has run, or failed. */
  onOperation(event: ConvertCodeOperation): void;
  signal: AbortSignal;
}

/**
 * Converts the code: the model's last answer, with the bundle and the report once import_bundle
 * succeeds. Rejects as the tool loop does (../assistant/loop.ts), as "The conversion".
 */
export function convert(options: ConversionOptions): Promise<ConvertCodeResult> {
  return new Conversion(options).run();
}

class Conversion {
  private readonly options: ConversionOptions;
  private readonly operations: Operations;
  private readonly files: ImportFiles;
  private readonly turns: Turns;
  // Whether the code is a workbook or a CSV file, whose data the model gets only the first rows of
  private readonly sheet: boolean;
  // The workbooks whose tables are in the draft
  private readonly tabled = new Set<string>();
  // The projects whose data files are in the draft
  private readonly unpacked = new Set<string>();
  // The bricks that load each workbook's tables, by the workbook's name and the table's id
  private readonly loaders = new Map<string, Map<string, string>>();
  // Each workbook's skeleton (skeleton.ts), by file name, which the coordinator gets once, with the
  // answer of the specialist that analysed it
  private readonly skeletons = new Map<string, Skeleton>();
  private readonly skeletonsGiven = new Set<string>();
  // The user's own dagboards, by their stored ids, as the draft held them before the first save
  private existing?: Promise<Set<string>>;
  private handed?: { bundle: Uint8Array; report: ConvertCodeReport };
  // The object id of the last dagboard the agents saved in the draft, which a conversion that stops
  // early hands over unfinished
  private saved?: string;
  // What this attempt and any earlier one have done, for a later attempt
  private readonly progress: ConversionProgress;
  // The files and steps that each agent's context has read whole, by the context's id: read_code's
  // answers stay in the context, so reading them again would only send them twice with every call
  private readonly reads = new Map<string, Set<string>>();
  // The bricks that each agent's context has had listed, by the context's id
  private readonly listed = new Map<string, Set<string>>();
  private contexts = 0;

  constructor(options: ConversionOptions) {
    this.options = options;
    this.operations = new Operations(options.draft);
    this.files = new ImportFiles([options.code, ...options.data], options.analyser, options.signal);
    this.turns = new Turns(options.maxTurns, WHO, 'handing you a dagboard');
    this.sheet = endsIn(options.code.name, WORKBOOK_EXTENSIONS) || endsIn(options.code.name, TABLE_EXTENSIONS);
    this.progress = { bricks: [...(options.earlier?.bricks ?? [])], answers: [...(options.earlier?.answers ?? [])] };
  }

  async run(): Promise<ConvertCodeResult> {
    const { engine, meter, signal } = this.options;
    let last: EngineMessage;
    try {
      ({ last } = await runToolLoop({
        engine, instructions: instructionsIn(COORDINATOR_INSTRUCTIONS, this.options.language, READ), tools: COORDINATOR_TOOLS, messages: [said(this.request())], turns: this.turns,
        ...(meter !== undefined && { meter }), who: WHO, signal, run: (name, args) => this.call(COORDINATOR, name, args, COORDINATOR),
      }));
    } catch (err) {
      if (signal.aborted || this.saved === undefined) {
        throw err;
      }
      return this.unfinished(err, this.saved);
    }
    return { type: 'result', answer: textOf(last), ...this.handed, ...this.source(), ...this.spent() };
  }

  // A conversion that stopped early, such as at its spend limit or its turns' limit, or on the
  // vendor's error, after saving a dagboard: that dagboard, for the user to review or discard
  // rather than lose what was paid for, with a report that says why it is unfinished. Rejects with
  // `err` when the dagboard can't be exported.
  private async unfinished(err: unknown, objectId: string): Promise<ConvertCodeResult> {
    const why = messageOf(err);
    let bundle: Uint8Array;
    try {
      bundle = await this.options.exportDagboard(objectId);
    } catch {
      throw err;
    }
    const report: ConvertCodeReport = {
      dagboard: objectId, summary: `Unfinished: the conversion stopped before it was done, and this is the last dagboard it saved. ${why}`, map: [], checks: [], missingPackages: [],
    };
    return { type: 'result', answer: why, bundle, report, unfinished: why, ...this.source(), ...this.spent() };
  }

  private source(): { source?: ConvertedRepo } {
    const { repo } = this.options;
    return repo === undefined ? {} : { source: repo.source };
  }

  private spent(): { spent?: AiSpend } {
    const { meter } = this.options;
    return meter === undefined ? {} : { spent: meter.spent() };
  }

  // The first message: the files, the specialist for the code, and the user's prompt
  private request(): string {
    const { code, repo, data, prompt } = this.options;
    const specialist = specialistFor(code.name);
    const kind = specialist?.id === PROJECT
      ? 'project'
      : endsIn(code.name, WORKBOOK_EXTENSIONS) ? 'workbook' : endsIn(code.name, TABLE_EXTENSIONS) ? 'CSV file' : 'code file';
    return [
      `Import the ${kind} \`${code.name}\` (${sizeOf(code)}) as a dagboard, with the ${specialist?.id ?? 'matching'} specialist.${repo === undefined ? '' : ` ${fromRepo(repo)}`}`,
      data.length === 0 ? 'The user added no data files.' : `The user added these data files: ${data.map((f) => `\`${f.name}\` (${sizeOf(f)})`).join(', ')}.`,
      prompt.trim() === '' ? 'The user gave no prompt.' : `The user's prompt:\n\n${prompt.trim()}`,
      ...this.earlierNote(),
    ].join('\n\n');
  }

  // What an earlier attempt did, for the coordinator: the specialists' answers, which it needn't
  // ask for again, and the bricks, which a specialist handed a file again needn't write again
  private earlierNote(): string[] {
    const { bricks, answers } = this.options.earlier ?? { bricks: [], answers: [] };
    if (bricks.length === 0 && answers.length === 0) {
      return [];
    }
    return [
      'An earlier attempt at this conversion stopped before it was done, and what it did is still in the workspace, so build on it rather than do it again.',
      ...(bricks.length === 0 ? [] : [`It wrote and checked these bricks: ${bricks.map((id) => `\`${id}\``).join(', ')}. Use them as they are, and read one with get_function only when you need its inputs or outputs. A specialist that you hand a file to is told of them too, and writes only what's missing.`]),
      ...answers.map(({ specialist, file, answer }) => `The ${specialist} specialist already answered for \`${file}\`, so don't hand it that file again:\n\n${answer}`),
    ];
  }

  // What an earlier attempt wrote, for a specialist
  private bricksNote(): string {
    const bricks = this.options.earlier?.bricks ?? [];
    return bricks.length === 0
      ? ''
      : `\n\nAn earlier attempt at this conversion already wrote and checked these bricks, which are in the workspace: ${bricks.map((id) => `\`${id}\``).join(', ')}. Reuse those that fit, reading one with get_function only when you need its code, and write only what's missing.`;
  }

  private remember(): void {
    this.options.onProgress?.({ bricks: [...this.progress.bricks], answers: [...this.progress.answers] });
  }

  // Runs a tool for an agent, and tells of it
  private async call(agent: string, name: string, args: unknown, context: string): Promise<ToolOutcome> {
    const target = targetOf(name, args);
    try {
      const outcome = await this.dispatch(agent, name, args, context);
      this.options.onOperation({ type: 'operation', agent, operation: name, target, ...this.spent() });
      return outcome;
    } catch (err) {
      if (!this.options.signal.aborted && !(err instanceof UnknownOperation) && !(err instanceof StopLoop)) {
        this.options.onOperation({ type: 'operation', agent, operation: name, target, error: messageOf(err), ...this.spent() });
      }
      throw err;
    }
  }

  private async dispatch(agent: string, name: string, args: unknown, context: string): Promise<ToolOutcome> {
    const from = importCode.specialists.find(({ id }) => id === agent);
    if (from !== undefined && !toolsOf(from).some((tool) => tool.name === name)) {
      if (name === SPECIALIST_TOOL || ALL_OPERATIONS.some((operation) => operation.name === name)) {
        throw new Error(`${name} isn't one of your operations: the coordinator builds the dagboard from your answer`);
      }
      throw new UnknownOperation(name);
    }
    if (from === undefined && !COORDINATOR_TOOLS.some((tool) => tool.name === name)) {
      throw new UnknownOperation(name);
    }
    switch (name) {
      case SPECIALIST_TOOL:
        return { output: await this.askSpecialist(objectOf(args), from) };
      case 'analyze_code':
        return { output: await this.files.analyse(objectOf(args)) };
      case 'read_code':
        return { output: await this.readCode(objectOf(args), context) };
      case 'analyze_project':
        return { output: await this.analyseProject(objectOf(args)) };
      case 'analyze_sheet':
        return { output: await this.analyseSheet(objectOf(args)) };
      case 'read_sheet':
        return { output: await this.files.readSheet(objectOf(args)) };
      case 'import_bundle':
        return this.importBundle(objectOf(args));
      case 'create_function':
        return { output: await this.createFunction(args) };
      case 'list_functions':
        return { output: await this.listFunctions(context) };
      case 'save_dagboard': {
        await this.checkFreeName(objectOf(args));
        const { output } = await this.operations.run(name, args, ROOT_ORG, this.options.signal);
        this.saved = savedObjectId(args) ?? this.saved;
        return { output };
      }
      default: {
        const { output } = await this.operations.run(name, args, ROOT_ORG, this.options.signal);
        return { output };
      }
    }
  }

  // list_functions, brief: with the default libraries, the full metadata of every brick is some
  // 140,000 tokens, which would stay in the agent's conversation and be sent with every later call.
  // Each brick gets its name, its docstring's first sentence, its inputs, its outputs and its
  // runtime, and get_function gives the rest. A context that lists again gets only the bricks it
  // hasn't had, such as those written since.
  private async listFunctions(context: string): Promise<string> {
    const { output } = await this.operations.run('list_functions', {}, ROOT_ORG, this.options.signal);
    const listed = this.listed.get(context) ?? new Set<string>();
    const { items, before } = briefList(output, listed);
    this.listed.set(context, listed);
    return JSON.stringify({
      items,
      note: `Each brick's docstring is cut to its first sentence: get_function gives a brick's whole docstring, its inputs' types and fixtures, and its code.${before === 0 ? '' : ` The other ${before} bricks are as listed earlier in this conversation.`}`,
    });
  }

  // create_function, which in a conversion also runs the new brick on its input_fixtures, as
  // call_function would, so that checking a brick takes no model call of its own: the answer holds
  // the run's outputs or error, or why the brick couldn't run
  private async createFunction(args: unknown): Promise<string> {
    const { signal } = this.options;
    const { output } = await this.operations.run('create_function', args, ROOT_ORG, signal);
    let created: Args;
    let functionId: string;
    try {
      created = objectOf(JSON.parse(output));
      functionId = stringOf(created, 'function_id');
    } catch {
      return output;
    }
    if (!this.progress.bricks.includes(functionId)) {
      this.progress.bricks.push(functionId);
    }
    this.remember();
    try {
      const inputs = await this.fixturesOf(functionId);
      const { output: ran } = await this.operations.run('call_function', { function_id: functionId, inputs_json: JSON.stringify(inputs) }, ROOT_ORG, signal);
      return JSON.stringify({ ...created, fixtures_run: JSON.parse(ran) as unknown });
    } catch (err) {
      signal.throwIfAborted();
      return JSON.stringify({ ...created, fixtures_run_failed: `it couldn't run on its fixtures: ${messageOf(err)}` });
    }
  }

  // A brick's inputs' fixtures, from its module's input_fixtures, as call_function's inputs: an
  // input with none takes its default
  private async fixturesOf(functionId: string): Promise<{ items: { name: string; value: unknown }[] }> {
    const { output } = await this.operations.run('get_function', { function_id: functionId }, ROOT_ORG, this.options.signal);
    const { metadata } = JSON.parse(output) as { metadata?: { inputs?: { name?: string; spec?: { fixture?: unknown } }[] } };
    const items = (metadata?.inputs ?? []).flatMap(({ name, spec }) => (name === undefined || spec?.fixture === undefined ? [] : [{ name, value: spec.fixture }]));
    return { items };
  }

  // ask_specialist: the specialist's loop, in its own context, whose answer is the result. A
  // specialist whose tools failed fails the hand-off, so the coordinator, or the specialist that
  // handed the file on, can try again or fall back; anything else, such as the vendor refusing the
  // key, stops the conversion.
  private async askSpecialist(args: Args, from?: Specialist): Promise<string> {
    const id = stringOf(args, 'specialist');
    const choices = from === undefined ? importCode.specialists : importCode.specialists.filter((s) => from.specialists.includes(s.id));
    const specialist = choices.find((s) => s.id === id);
    if (specialist === undefined) {
      throw new Error(`there's no specialist ${id} for you; the specialists are ${choices.map((s) => s.id).join(', ')}`);
    }
    const file = this.files.file(stringOf(args, 'file'));
    const brief = stringOf(args, 'brief').trim();
    const context = `${id}#${++this.contexts}`;
    let last: EngineMessage;
    try {
      const { engine, meter } = this.options.writer ?? this.options;
      ({ last } = await runToolLoop({
        engine,
        instructions: instructionsIn(SPECIALIST_INSTRUCTIONS.get(specialist.id) ?? specialistInstructions(specialist), this.options.language, READ),
        tools: toolsOf(specialist),
        effort: SPECIALIST_EFFORT,
        messages: [said(`Import \`${file.name}\` (${file.size}).${brief === '' ? '' : `\n\n${brief}`}${this.bricksNote()}`)],
        turns: this.turns,
        ...(meter !== undefined && { meter }),
        who: `The ${id} specialist`,
        signal: this.options.signal,
        run: (name, toolArgs) => this.call(id, name, toolArgs, context),
      }));
    } catch (err) {
      if (err instanceof ToolsFailed) {
        throw new Error(err.message, { cause: err });
      }
      throw new StopLoop(err);
    }
    const answer = textOf(last).trim() || `The ${id} specialist gave no answer.`;
    if (from === undefined) {
      this.progress.answers.push({ specialist: id, file: file.name, answer });
      this.remember();
    }
    return from === undefined ? `${answer}${this.newSkeletons()}` : answer;
  }

  // save_dagboard's name, which must be one the user's workspace didn't have, so the converted
  // dagboard never takes the place of one of the user's: the review would offer only to keep the
  // user's, without the converted one, or to replace it. Saving its own dagboard again is fine.
  private async checkFreeName(args: Args): Promise<void> {
    let id: string;
    let objectId: string;
    try {
      id = stringOf(storedArgs('save_dagboard', args), 'resource_id');
      ({ objectId } = resourceId(id));
    } catch {
      // save_dagboard fails, saying why
      return;
    }
    this.existing ??= this.dagboards();
    const existing = await this.existing;
    if (!existing.has(id)) {
      return;
    }
    const prefix = id.slice(0, id.length - objectId.length);
    let n = 2;
    while (existing.has(`${prefix}${objectId} ${n}`)) {
      n++;
    }
    throw new Error(
      `the user already has a dagboard ${objectId}, which the converted one mustn't replace: save it under a name they don't have, such as ${objectId} ${n}, and name that in import_bundle`,
    );
  }

  // The stored ids of the dagboards in the draft
  private async dagboards(): Promise<Set<string>> {
    const { items = [] } = (await this.options.draft.unary('mq.object_store.SimpleObjectStore/ListObjects', {
      bucket: { objectType: DAGBOARD, org: ROOT_ORG, name: '*' }, includePrivateBuckets: true,
    }, { metadata: {}, signal: this.options.signal })) as { items?: { org?: string; bucket?: string; name?: string }[] };
    return new Set(items.map(({ org = '', bucket = '', name = '' }) => [DAGBOARD, org, bucket, name].join('/')));
  }

  // read_code, which reads no file in a conversion of a workbook or a CSV file: it would give the
  // model the whole table, though the vendor gets only its first rows, from analyze_sheet and
  // read_sheet, as the app tells the user
  private async readCode(args: Args, context: string): Promise<string> {
    if (this.sheet) {
      const { code } = this.options;
      throw new Error(`read_code reads no file in the import of ${code.name}, whose data the AI vendor gets only the first rows of: read it with analyze_sheet and read_sheet`);
    }
    const file = typeof args.file === 'string' ? args.file : '';
    const steps = Array.isArray(args.steps) ? (args.steps as unknown[]).filter((step): step is string => typeof step === 'string') : null;
    const read = this.reads.get(context) ?? new Set<string>();
    const asked = steps === null ? [`${file}\n*`] : steps.map((step) => `${file}\n${step}`);
    const whole = read.has(`${file}\n*`);
    if (whole || (asked.length > 0 && asked.every((key) => read.has(key)))) {
      return `You have already read ${whole ? `all of \`${file}\`` : `these steps of \`${file}\``} earlier in this conversation, and its answer is still above: use that rather than read it again.`;
    }
    const output = await this.files.read(args);
    for (const key of asked) {
      read.add(key);
    }
    this.reads.set(context, read);
    const added = this.options.data.find(({ name }) => name === file)?.data.byteLength;
    if (added !== undefined) {
      return added > COPIED_DATA_BYTES ? firstLinesOf(output, added, ADDED_DATA_NOTE) : output;
    }
    const zipped = endsIn(file, PROJECT_DATA_EXTENSIONS) ? this.files.bytesInZip(file) : undefined;
    return zipped !== undefined && zipped > COPIED_DATA_BYTES ? firstLinesOf(output, zipped, PROJECT_DATA_NOTE) : output;
  }

  // analyze_project: the project's overview, once the data files its code reads are in the draft
  private async analyseProject(args: Args): Promise<string> {
    const overview = await this.files.analyseProject(args);
    const name = stringOf(args, 'file');
    if (!this.unpacked.has(name)) {
      const files = this.files.projectData(name, overview);
      if (files.length > 0) {
        await this.options.writeData(files);
      }
      this.unpacked.add(name);
    }
    return overview;
  }

  // analyze_sheet: the workbook's analysis, once its tables are in the draft as data files
  private async analyseSheet(args: Args): Promise<string> {
    const file = this.files.file(stringOf(args, 'file'));
    const analysis = await this.files.analyseSheet(args);
    if (!this.tabled.has(file.name)) {
      const tables = await this.files.sheetTables(file);
      const encoder = new TextEncoder();
      await this.options.writeData(tables.map(({ path, text }) => ({ path, bytes: encoder.encode(text) })));
      this.tabled.add(file.name);
      const loaders = await this.createLoaders(tablesOf(analysis));
      this.loaders.set(file.name, loaders);
      this.skeletons.set(file.name, skeletonOf(titleOf(file.name), inputsOf(analysis), await this.loaderBricks(loaders)));
    }
    return withLoaders(analysis, this.loaders.get(file.name));
  }

  // The bricks that load the workbook's tables, which the conversion writes itself (loaders.ts), by
  // table id: in a Python runtime that lists pandas, or the first Python runtime, under names the
  // user's bricks don't have. A loader that can't be created is left out, for the model to write.
  private async createLoaders(tables: AnalysedTable[]): Promise<Map<string, string>> {
    const created = new Map<string, string>();
    if (tables.length === 0) {
      return created;
    }
    const { signal } = this.options;
    let runtime: string | undefined;
    let taken: Set<string>;
    try {
      const { items = [] } = JSON.parse((await this.operations.run('list_runtime_environments', {}, ROOT_ORG, signal)).output) as {
        items?: { runtime?: string; dependencies?: { name?: string }[] }[];
      };
      runtime = (items.find(({ dependencies = [] }) => dependencies.some(({ name }) => name?.toLowerCase() === 'pandas')) ?? items[0])?.runtime;
      const { items: functions = {} } = JSON.parse((await this.operations.run('list_functions', {}, ROOT_ORG, signal)).output) as { items?: Record<string, unknown> };
      taken = new Set(Object.keys(functions));
    } catch {
      signal.throwIfAborted();
      return created;
    }
    if (runtime === undefined) {
      return created;
    }
    for (const { table, name, code } of loadersOf(tables, (n) => taken.has(n))) {
      try {
        const { output } = await this.operations.run('create_function', { name, code, runtime }, ROOT_ORG, signal);
        created.set(table, stringOf(objectOf(JSON.parse(output)), 'function_id'));
      } catch {
        signal.throwIfAborted();
      }
    }
    return created;
  }

  // The loaders' bricks with their outputs, for their nodes in the skeleton. A loader whose brick
  // can't be read is left out of it, for the model to add.
  private async loaderBricks(loaders: Map<string, string>): Promise<LoaderBrick[]> {
    const bricks: LoaderBrick[] = [];
    for (const [table, functionId] of loaders) {
      try {
        const { output } = await this.operations.run('get_function', { function_id: functionId }, ROOT_ORG, this.options.signal);
        const { metadata } = JSON.parse(output) as { metadata?: { outputs?: { name?: string; dataType?: unknown }[] } };
        bricks.push({ table, functionId, outputs: metadata?.outputs ?? [] });
      } catch {
        this.options.signal.throwIfAborted();
      }
    }
    return bricks;
  }

  // The skeletons of the workbooks analysed since the coordinator last got one, to add to a
  // specialist's answer to the coordinator
  private newSkeletons(): string {
    const parts: string[] = [];
    for (const [file, skeleton] of this.skeletons) {
      if (!this.skeletonsGiven.has(file)) {
        this.skeletonsGiven.add(file);
        parts.push(`\n\n## Skeleton of \`${file}\`\n${JSON.stringify(skeleton)}`);
      }
    }
    return parts.join('');
  }

  // import_bundle: the saved dagboard, if it validates, as a bundle for the user's review, with the report
  private async importBundle(args: Args): Promise<ToolOutcome> {
    const { resourceId, objectId, report } = await checkImport(this.operations, args, ROOT_ORG, this.options.signal);
    this.handed = { bundle: await this.options.exportDagboard(objectId), report };
    return { output: inReview(resourceId), done: true };
  }
}

// The analysis with each table's loader, the brick that the conversion wrote to load it, if any
function withLoaders(analysis: string, loaders: Map<string, string> | undefined): string {
  if (loaders === undefined || loaders.size === 0) {
    return analysis;
  }
  try {
    const parsed = JSON.parse(analysis) as { tables?: { id?: string; loader?: string }[] };
    for (const table of parsed.tables ?? []) {
      const loader = table.id === undefined ? undefined : loaders.get(table.id);
      if (loader !== undefined) {
        table.loader = loader;
      }
    }
    return JSON.stringify(parsed);
  } catch {
    return analysis;
  }
}

// list_functions's answer, brief, without the bricks in `listed`, which gains those it gives:
// each brick's name, its docstring's first sentence, its inputs and outputs with their kinds, and
// its runtime. An answer it can't read is given as it is.
function briefList(output: string, listed: Set<string>): { items: Record<string, unknown>; before: number } {
  let all: Record<string, { doc?: string; inputs?: { name?: string; spec?: { dataType?: object } }[]; outputs?: { name?: string; dataType?: object }[]; runtime?: string }>;
  try {
    all = (JSON.parse(output) as { items?: typeof all }).items ?? {};
  } catch {
    return { items: { output }, before: 0 };
  }
  const kind = (dataType: object | undefined) => Object.keys(dataType ?? {})[0] ?? 'any';
  const items: Record<string, unknown> = {};
  let before = 0;
  for (const [id, { doc = '', inputs = [], outputs = [], runtime }] of Object.entries(all)) {
    if (listed.has(id)) {
      before++;
      continue;
    }
    listed.add(id);
    items[id] = {
      doc: firstSentence(doc),
      inputs: inputs.map(({ name = '', spec }) => `${name}: ${kind(spec?.dataType)}`),
      outputs: outputs.map(({ name = '', dataType }) => (name === '' ? kind(dataType) : `${name}: ${kind(dataType)}`)),
      ...(runtime !== undefined && { runtime }),
    };
  }
  return { items, before };
}

// A docstring's first sentence, or its first LIST_DOC_CHARS characters, on one line
function firstSentence(doc: string): string {
  const text = doc.trim().split(/\n\s*\n/)[0]!.replace(/\s+/g, ' ');
  const end = text.search(/[.!?](\s|$)/);
  const sentence = end < 0 ? text : text.slice(0, end + 1);
  return sentence.length <= LIST_DOC_CHARS ? sentence : `${sentence.slice(0, LIST_DOC_CHARS - 1)}…`;
}

// The object id of the dagboard that save_dagboard saved, from its arguments
function savedObjectId(args: unknown): string | undefined {
  try {
    return resourceId(stringOf(storedArgs('save_dagboard', objectOf(args)), 'resource_id')).objectId;
  } catch {
    return undefined;
  }
}

// What an operation touched, for its event, by its stored id, which the app reads
function targetOf(name: string, args: unknown): string {
  let fields = (args !== null && typeof args === 'object' ? args : {}) as Args;
  try {
    fields = storedArgs(name, fields);
  } catch {
    // The operation fails, saying which ref names nothing
  }
  const field = (key: string): string => (typeof fields[key] === 'string' ? fields[key] : '');
  switch (name) {
    case 'create_function':
      return field('name') === '' ? '' : `_private/${field('name')}`;
    case SPECIALIST_TOOL:
      return field('specialist');
    case 'analyze_code':
    case 'read_code':
    case 'analyze_project':
    case 'analyze_sheet':
    case 'read_sheet':
      return field('file');
    default:
      return field('function_id') || field('resource_id');
  }
}

// Where a repo's project came from, for the first message
function fromRepo({ source: { repo, ref, commit, folder }, leftOut }: { source: ConvertedRepo; leftOut: number }): string {
  const at = ref === commit ? `commit ${commit}` : `${ref}, commit ${commit}`;
  const what = folder === undefined ? `the GitHub repo ${repo.host}/${repo.path}` : `the folder ${folder} of the GitHub repo ${repo.host}/${repo.path}`;
  const left = leftOut === 0 ? '' : `, leaving out ${leftOut} hidden, generated or compiled file${leftOut === 1 ? '' : 's'}`;
  return `The zip holds the files of ${what} at ${at}${left}.`;
}

const endsIn = (name: string, extensions: readonly string[]): boolean => extensions.some((extension) => name.toLowerCase().endsWith(extension));

const said = (text: string): EngineMessage => ({ role: 'user', parts: [{ type: 'text', text }] });

const PROJECT = 'project';

// The specialist for a file, by its name's extension
/** The specialist a file of this name goes to, by its name's ending. */
export const specialistFor = (name: string): Specialist | undefined =>
  importCode.specialists.find(({ extensions }) => extensions.some((e) => name.toLowerCase().endsWith(e)));

// A workbook's title, for its dagboard's tab: its file's name, without its folders or its extension
const titleOf = (name: string): string => name.slice(name.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '') || name;

// read_code's answer for a data file larger than COPIED_DATA_BYTES: each step's first lines, up to
// DATA_PREVIEW_CHARS, cut at a line end and marked truncated, with a note of its size and `why`. An
// answer that isn't read_code's JSON is given as it came.
function firstLinesOf(output: string, bytes: number, why: string): string {
  let answer: { steps?: { source?: unknown; truncated?: boolean; lines?: { start?: number; end?: number } }[] } & Record<string, unknown>;
  try {
    answer = JSON.parse(output) as typeof answer;
  } catch {
    return output;
  }
  for (const step of answer.steps ?? []) {
    const { source } = step;
    if (typeof source !== 'string' || source.length <= DATA_PREVIEW_CHARS) {
      continue;
    }
    const end = source.lastIndexOf('\n', DATA_PREVIEW_CHARS);
    const first = source.slice(0, end > 0 ? end + 1 : DATA_PREVIEW_CHARS);
    step.source = first;
    step.truncated = true;
    if (step.lines !== undefined && typeof step.lines.start === 'number') {
      step.lines.end = step.lines.start + first.split('\n').length - 2;
    }
  }
  return JSON.stringify({
    ...answer,
    note: `The file has ${bytes.toLocaleString('en-US')} bytes, ${why}`,
  });
}

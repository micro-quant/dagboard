// What the endpoint tells the model: a call's answer, the server's instructions, and where the
// app is for a client that shows none.
import { instructionSections, sectionIn, sectionMarkdown, type Operation } from '@microquant/contracts/ai';
import {
  APP_VARIANTS, BUILD_DAGBOARD, confirmedInApp, CREATE_FUNCTIONS, ENDPOINT_OPERATIONS, READ_INSTRUCTIONS, SEARCH_FUNCTIONS, START_IMPORT,
} from '@microquant/contracts/mcp-app';

/** What to tell the user when the client shows no app: nothing ran, and where the app is. */
export function noAppText(appBase: string): string {
  return (
    `If no app shows with this answer, this client doesn't show MCP apps, and nothing ran. ` +
    `Tell the user to open dagboard.ai at ${appBase} and ask its assistant there.`
  );
}

/**
 * What a tool call's answer tells the model: where the call runs, and where its outcome comes from,
 * and, unless the client said it shows apps, where the app is should none show.
 */
export function callText(operation: Operation<string>, appBase: string, shows = false): string {
  const where = confirmedInApp(operation)
    ? ', once the user confirms it there'
    : operation.name === START_IMPORT
      ? ', where the user picks the files to import unless you passed them, and confirms that data files you passed go in the workspace'
      : '';
  return (
    `dagboard.ai runs “${operation.title}” in the user's browser, in the app this client shows with the call${where}. ` +
    `The app tells you what came of it once it has run.${shows ? '' : ` ${noAppText(appBase)}`}`
  );
}

/**
 * `name`, once it's checked to be one of the endpoint's tools, as the contracts name them: the
 * instructions name no tool by a name the endpoint doesn't serve, and a tool renamed in the
 * contracts fails here, and every test that reads the instructions, rather than go stale.
 */
function tool(name: string): string {
  if (!ENDPOINT_OPERATIONS.some((operation) => operation.name === name)) {
    throw new Error(`The server's instructions name ${name}, which isn't one of the endpoint's tools.`);
  }
  return name;
}

/** The names of `tools` as a list in a sentence, such as `a, b and c`. */
const listed = (tools: readonly string[]): string => (tools.length < 2 ? tools.join('') : `${tools.slice(0, -1).join(', ')} and ${tools.at(-1)}`);

/**
 * The tools an import and an edit go on to use, and why neither needs validate_dagboard. A client
 * that has the model load a tool's schema before it calls it, from the tools' names alone, then
 * loads them in one round, rather than in several, or after a call it refused for want of one.
 * They name only tools that an import or an edit calls, as the import's and the chat's sections
 * have it: start_import's answer gives the runtimes, the user's dagboards and the common widgets
 * that list_runtime_environments, list_dagboards and widget_catalog would, and compute_dag and
 * save_dagboard validate the dagboard first.
 */
function toolsText(): string {
  const reads = (kind: string, tools: readonly string[]) => `${listed(tools.map(tool))} for ${kind}`;
  const importTools = [BUILD_DAGBOARD, CREATE_FUNCTIONS, 'create_function', 'call_function', 'compute_dag', 'save_dagboard', 'import_bundle'].map(tool);
  const editTools = ['create_function', 'call_function', 'compute_dag', 'save_dagboard'].map(tool);
  return (
    `An import uses ${tool(START_IMPORT)}; the tools that read its files: ` +
    `${reads('a notebook or a Python module', ['analyze_code', 'read_code'])}, ${reads("a project's zip", ['analyze_project', 'read_code'])}, ` +
    `with those of the files it holds, and ${reads('an Excel workbook or a CSV file', ['analyze_sheet', 'read_sheet'])}; ` +
    `then ${listed(importTools)}.\n` +
    `A change to a dagboard uses ${tool('get_dagboard')}, with with_code true when you'll change its bricks, ` +
    `and ${tool('get_function')} for a brick whose code it leaves out, then ${listed(editTools)}.\n` +
    'If this client has you load a tool before you call it, load the tools an import or a change uses together, at its start.\n' +
    `${tool('compute_dag')} and ${tool('save_dagboard')} validate the dagboard first and answer with its bad nodes, ` +
    `so you needn't call ${tool('validate_dagboard')} before them: it's only for a check without computing.\n`
  );
}

/**
 * The server's instructions: how to use the operations, as the app's variants say, and where their
 * outcomes come from, the tools an import and an edit use, and, unless the client said it shows
 * apps, where the app is should none show.
 */
export function serverInstructions(appBase: string, shows = false): string {
  const [usage] = instructionSections;
  return (
    `${sectionMarkdown(sectionIn(usage!, APP_VARIANTS))}\n` +
    "Each tool runs in dagboard.ai's app, which this client shows in the conversation, on the workspace in the user's browser: " +
    "a tool's answer only says that it runs there, and the app then tells you its output, in the conversation, once it has run. " +
    'A write runs only once the user confirms it in the app, and its call waits for that: before you make one, tell the user to confirm it in dagboard.ai.\n' +
    `Before you make or change a brick or a dagboard, call ${READ_INSTRUCTIONS} once in the conversation, and follow what it says: ` +
    'how to write Logic Bricks, Link Bricks, dagboards and their layout, whole apps, and Input and Viz Bricks.\n' +
    `To find a brick, or to check one you wrote, call ${SEARCH_FUNCTIONS} with a word of its name or of what it does, before you list every brick with list_functions, whose answer is long.\n` +
    `To import a notebook, a Python module, a project's zip, an Excel workbook or a CSV file as a dagboard, call ${START_IMPORT} first: its output gives the instructions for the import.\n` +
    toolsText() +
    (shows ? '' : `If this client shows no app with a tool's answer, nothing ran: tell the user to open dagboard.ai at ${appBase} and ask its assistant there.\n`)
  );
}

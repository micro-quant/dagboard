// What the endpoint tells the model: a call's answer, the server's instructions, and where the
// app is for a client that shows none.
import { instructionSections, sectionIn, sectionMarkdown, type Operation } from '@microquant/contracts/ai';
import { APP_VARIANTS, confirmedInApp, READ_INSTRUCTIONS, SEARCH_FUNCTIONS, START_IMPORT } from '@microquant/contracts/mcp-app';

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
 * The server's instructions: how to use the operations, as the app's variants say, and where their
 * outcomes come from, and, unless the client said it shows apps, where the app is should none show.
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
    (shows ? '' : `If this client shows no app with a tool's answer, nothing ran: tell the user to open dagboard.ai at ${appBase} and ask its assistant there.\n`)
  );
}

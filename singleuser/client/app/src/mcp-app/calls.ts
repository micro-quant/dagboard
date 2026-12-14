// The tool call that the AI client shows the app for: its AI operation (contracts/ai),
// which the endpoint's answer names, or else the tool the client says it rendered the app for; its
// id, from the endpoint's answer, or else the client's; the calls the app ran, since a client that
// shows the conversation again replays them; what the model gets once a call has run or the user
// declined it; the page that shows what it ran; and what the call panel says of an import's
// start and its report, and of the Input or Viz Brick that create_widget made.
// A call that already ran in the user's own app tab, through the local server's relay,
// says so (`ranInTab`), and the frame runs nothing for it. The hosted endpoint's answers say the
// account is the user's too (`account`), and its tools for the account's dagboards are calls
// the frame runs too (account.ts).
import { formatList, t } from '@microquant/model/core/i18n/locale';
import { operationIn, type Operation } from '@microquant/contracts/ai';
import type { ConvertCodeReport } from '@microquant/contracts/code-import';
import { ACCOUNT_TOOLS, accountOperation, readAccountAnswer, type AccountAnswer } from '@microquant/contracts/mcp-account';
import { PRIVATE_BUCKET, refOfText, routeFor, type Ref } from '@microquant/contracts/names';
import {
  APP_OPERATIONS, APP_VARIANTS, appArguments, appOperation, appOperationIn, BUILD_DAGBOARD, BUILD_FROM_MODULE, CREATE_FUNCTIONS, importDataFolder, readAnswer, readOnlyInApp, START_IMPORT, type RunOperationResult,
} from '@microquant/contracts/mcp-app';
import { APP_LINKS } from '../scope.ts';
import { textOf, type CallToolResult, type HostContext, type ToolDescription } from './bridge.ts';

export interface ToolCall {
  operation: Operation<string>;
  /** The model's arguments. */
  arguments: Record<string, unknown>;
  /** The call's id, if the endpoint or the client gave one. */
  id?: string;
  /** Whether it already ran in the user's own app tab, through the local server's relay, so the frame runs nothing. */
  ranInTab?: true;
  /** The hosted endpoint's part of the answer: the user's account is where the call saves too, and the dagboard it opened. */
  account?: AccountAnswer;
  /**
   * The prototype variants that the endpoint said it turned on (OPT_IN_VARIANTS), whose operations
   * and arguments the call may use; absent for none, when `operation` is none of theirs and
   * `arguments` hold none of theirs.
   */
  variants?: string[];
}

/** What the client showed the app for isn't a call the app can run. */
export class NotACall extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotACall';
  }
}

/**
 * The call, from the model's arguments, the endpoint's answer and the client's context. An answer
 * that failed, or names no operation of the app's, isn't one. One whose answer says it ran in the
 * user's tab (`ranInTab`) is, failed or not, so the frame says where it ran, and runs nothing.
 */
export function toolCallOf(args: Record<string, unknown>, result: CallToolResult, context: HostContext): ToolCall {
  const answer = readAnswer(result.structuredContent);
  if (result.isError && answer?.ranInTab !== true) {
    throw new NotACall(textOf(result) || "dagboard.ai's endpoint refused the call.");
  }
  const name = answer?.operation ?? context.toolInfo?.tool?.name;
  if (name === undefined) {
    throw new NotACall("The AI client didn't say which of dagboard.ai's tools it called.");
  }
  const account = readAccountAnswer(result.structuredContent);
  const variants = answer?.variants ?? [];
  const operation = appOperationIn(name, variants) ?? (account === undefined ? undefined : accountOperation(name));
  if (operation === undefined) {
    throw new NotACall(`dagboard.ai has no tool ${name}.`);
  }
  if (operation.name === ACCOUNT_TOOLS.open && account?.opened === undefined) {
    throw new NotACall("dagboard.ai's endpoint gave no dagboard to open.");
  }
  const id = callId(answer, context);
  return {
    operation,
    arguments: appArguments(operation.name, args, variants),
    ...(id !== undefined && { id }),
    ...(answer?.ranInTab === true && { ranInTab: true }),
    ...(account !== undefined && { account }),
    ...(variants.length > 0 && { variants }),
  };
}

// The call's id: the endpoint's, from its answer, or else the client's, each with its own prefix
function callId(answer: ReturnType<typeof readAnswer>, context: HostContext): string | undefined {
  if (answer?.call !== undefined) {
    return `call:${answer.call}`;
  }
  const clientId = context.toolInfo?.id;
  return clientId === undefined ? undefined : `client:${String(clientId)}`;
}

// The model's argument `key`, where it's text that isn't empty
function textArgument(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

// The names of create_functions' or build_dagboard's bricks, in order, those that have one
function brickNames(args: Record<string, unknown>): string[] {
  const bricks = Array.isArray(args.bricks) ? (args.bricks as unknown[]) : [];
  return bricks.flatMap((brick) => {
    const name = typeof brick === 'object' && brick !== null ? textArgument(brick as Record<string, unknown>, 'name') : undefined;
    return name === undefined ? [] : [name];
  });
}

/**
 * build_from_module's call as the build_dagboard call it makes, for what the user confirms and the
 * page it opens: the dagboard, and the bricks that its module's functions marked @brick name. An
 * endpoint offers it only with the one_file_build variant on.
 */
function asBuild(call: ToolCall): ToolCall {
  const module = typeof call.arguments.module === 'string' ? call.arguments.module : '';
  const names = [...module.matchAll(/^@(?:\w+\.)?brick[ \t]*\r?\n(?:@.*\r?\n)*def[ \t]+(\w+)/gm)].map(([, name]) => ({ name }));
  return { ...call, operation: appOperation(BUILD_DAGBOARD)!, arguments: { resource_id: call.arguments.resource_id, bricks: names, dagboard: {} } };
}

/**
 * The app's own tools, as tools/list gives them: the operations, the import's and create_widgets',
 * which the endpoint lists too, with the descriptions of the app's variants, as the app runs them.
 */
export const APP_TOOLS: ToolDescription[] = APP_OPERATIONS.map((operation) => operationIn(operation, APP_VARIANTS)).map((operation) => ({
  name: operation.name,
  title: operation.title,
  description: operation.description,
  inputSchema: operation.inputSchema,
  annotations: { readOnlyHint: readOnlyInApp(operation) },
}));

const RAN_KEY = 'mcp-app.ran-calls';
// The ids kept, the latest last
const RAN_KEPT = 500;

/** The ids of the calls the app ran, or that the user declined. */
export interface RanCalls {
  has(id: string): boolean;
  add(id: string): void;
}

/**
 * The calls ran in `storage`: the frame's origin's localStorage by default, which is the client's,
 * so a replayed call doesn't run again. Without storage, a replayed call runs again.
 */
export function ranCalls(storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = windowStorage()): RanCalls {
  const read = (): string[] => {
    try {
      const ids: unknown = JSON.parse(storage?.getItem(RAN_KEY) ?? '[]');
      return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
    } catch {
      return [];
    }
  };
  return {
    has: (id) => read().includes(id),
    add: (id) => {
      try {
        storage?.setItem(RAN_KEY, JSON.stringify([...read().filter((kept) => kept !== id), id].slice(-RAN_KEPT)));
      } catch {
        // A full or refused storage keeps what it had
      }
    },
  };
}

function windowStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    // A frame with no storage of its own
    return undefined;
  }
}

/** The most of an operation's output that the model gets, in characters. */
export const MODEL_CONTEXT_LIMIT = 100_000;

/**
 * An operation's output as the model gets it, however it reaches the model: its first
 * MODEL_CONTEXT_LIMIT characters, then how many more there were. A dagboard's computed results
 * can be many megabytes, more than a model's context holds, and over the local server's relay,
 * more than one of its messages carries. The cut is between whole characters: the first half of
 * an emoji's UTF-16 pair alone isn't Unicode text, and the AI vendor's API refuses a request that
 * holds one.
 */
export function cut(text: string): string {
  if (text.length <= MODEL_CONTEXT_LIMIT) return text;
  const kept = text.slice(0, MODEL_CONTEXT_LIMIT).replace(/[\uD800-\uDBFF]$/u, '');
  return `${kept}\n… (${text.length - kept.length} more characters cut)`;
}

/** What the model gets once the app ran `call`: the operation's output, or why it failed. */
export function ranContext({ operation }: ToolCall, { output, isError }: RunOperationResult): string {
  return isError
    ? `dagboard.ai ran ${operation.name} in the user's browser, and it failed:\n${cut(output)}`
    : `dagboard.ai ran ${operation.name} in the user's browser. Its output:\n${cut(output)}`;
}

/**
 * What the model gets once the user declined `call`: for create_functions, that none of its bricks
 * was created, and for build_dagboard, that its dagboard wasn't saved either.
 */
export function declinedContext({ operation }: ToolCall): string {
  const declined = `The user declined ${operation.name}, so dagboard.ai didn't run it.`;
  switch (operation.name) {
    case CREATE_FUNCTIONS:
      return `${declined} None of its bricks was created.`;
    case BUILD_DAGBOARD:
    case BUILD_FROM_MODULE:
      return `${declined} None of its bricks was created, and no dagboard was saved.`;
    default:
      return declined;
  }
}

/**
 * What the model gets when the frame can't run `call`, since `reason` (support.ts): nothing ran,
 * and the link that opens it in the app, which the user follows.
 */
export function cantRunContext({ operation }: ToolCall, reason: string, link: string): string {
  return (
    `dagboard.ai can't run ${operation.name} in this client's frame, since ${reason}, so nothing ran. ` +
    `Give the user this link, which opens dagboard.ai in their browser, where its assistant can run it: ${link}`
  );
}

/**
 * The line that starts the model's next turn, in the user's place, once `call` ran or they declined
 * it, or the frame can't run it, with the `link` to open instead.
 */
export function followUp({ operation }: ToolCall, outcome: 'ran' | 'failed' | 'declined' | 'cant-run', link?: string): string {
  switch (outcome) {
    case 'ran':
      return `dagboard.ai ran “${operation.title}”.`;
    case 'failed':
      return `dagboard.ai's “${operation.title}” failed.`;
    case 'declined':
      return `I declined “${operation.title}”.`;
    case 'cant-run':
      return `dagboard.ai can't run “${operation.title}” here: I'll open ${link ?? 'it'} instead.`;
  }
}

// The app's names of a widget's kinds, as create_widget's kind gives them
const WIDGET_BRICKS: Record<string, string> = { input: 'Input Brick', visualization: 'Viz Brick' };

/** What a write changes, for the user to confirm. */
export function writeSummary(call: ToolCall): string {
  const { operation, arguments: args, account } = call;
  if (operation.name === BUILD_FROM_MODULE) {
    return writeSummary(asBuild(call));
  }
  const named = (key: string) => textArgument(args, key);
  switch (operation.name) {
    case 'save_dagboard': {
      const id = named('resource_id');
      if (account !== undefined) {
        return id === undefined
          ? t('Save a dagboard to your dagboard.ai account, with the bricks of yours it uses.')
          : t('Save the dagboard {name} to your dagboard.ai account, in place of any with its name, with the bricks of yours it uses.', { name: id });
      }
      return id === undefined
        ? t('Save a dagboard in your workspace.')
        : t('Save the dagboard {name} in your workspace, in place of any with its id.', { name: id.split('/').pop() ?? id });
    }
    case ACCOUNT_TOOLS.rename:
      return t('Rename the dagboard {name} to {newName} in your dagboard.ai account.', {
        name: named('resource_id') ?? '',
        newName: named('new_resource_id') ?? '',
      });
    case ACCOUNT_TOOLS.delete:
      return t('Delete the dagboard {name} from your dagboard.ai account, everywhere you open it. Its bricks stay.', { name: named('resource_id') ?? '' });
    case 'create_function': {
      const name = named('name');
      return name === undefined ? t('Create a Logic Brick in your workspace.') : t('Create the Logic Brick {name} in your workspace.', { name });
    }
    case CREATE_FUNCTIONS: {
      // Every brick by name, since the user confirms them all at once
      const names = brickNames(args);
      if (names.length === 0) {
        return t('Create Logic Bricks in your workspace.');
      }
      return names.length === 1
        ? t('Create the Logic Brick {name} in your workspace.', { name: names[0]! })
        : t('Create the Logic Bricks {names} in your workspace.', { names: formatList(names) });
    }
    case BUILD_DAGBOARD: {
      // Every brick by name, and the dagboard, since the user confirms them all at once
      const names = brickNames(args);
      const dagboard = args.dagboard !== null && typeof args.dagboard === 'object' ? named('resource_id') : undefined;
      if (dagboard === undefined) {
        return names.length === 0
          ? t('Create Logic Bricks in your workspace.')
          : names.length === 1
            ? t('Create the Logic Brick {name} in your workspace.', { name: names[0]! })
            : t('Create the Logic Bricks {names} in your workspace.', { names: formatList(names) });
      }
      return names.length === 0
        ? t('Compute and save the dagboard {name} in your workspace.', { name: dagboard })
        : names.length === 1
          ? t('Create the Logic Brick {brick} and save the dagboard {name} in your workspace.', { brick: names[0]!, name: dagboard })
          : t('Create the Logic Bricks {names} and save the dagboard {name} in your workspace.', { names: formatList(names), name: dagboard });
    }
    case START_IMPORT: {
      const [code, ...data] = Array.isArray(args.files) ? (args.files as { name?: unknown }[]) : [];
      return typeof code?.name === 'string'
        ? t('Import {name}, and {files}', { name: code.name, files: dataFilesGo(code.name, data.length) })
        : t('Import the code, and put its data files in your workspace.');
    }
    case 'create_widget': {
      const brick = WIDGET_BRICKS[String(args.kind)];
      const type = named('type');
      return brick === undefined || type === undefined
        ? t('Create an Input or Viz Brick in your workspace.')
        : t('Create the {brick} {type} in your workspace, in place of any of yours with its type.', { brick, type });
    }
    default:
      return t('{operation} in your workspace.', { operation: operation.title });
  }
}

// The page of a dagboard, named as people see it, `prices`, or by its stored id
function dagboardPage(resourceId: string): string | undefined {
  const ref = refOf(resourceId, 'dagboard');
  return ref === undefined ? undefined : APP_LINKS.dashboard(ref.org, ref.bucket, ref.name);
}

// The page of a brick, named as people see it, `double`, or by its stored id: @microquant/contracts/names'
// route, with no underscore names
function brickPage(functionId: string): string | undefined {
  const ref = refOf(functionId, 'function');
  return ref === undefined ? undefined : routeFor(ref);
}

// The ref that an operation's argument or what it made names, as the model writes refs or as
// a stored id, or undefined for text that names nothing
function refOf(text: string, kind: Ref['kind']): Ref | undefined {
  try {
    return refOfText(text, kind);
  } catch {
    return undefined;
  }
}

/**
 * The page that shows what `call` ran on, with its `result` if it ran: the dagboard it saved, got
 * or imported, the brick it made or ran, the first of the bricks it made, what build_dagboard
 * saved or made, or the dagboards it listed. A call that failed, or reads nothing the
 * app shows, has none.
 */
export function pageOf(call: ToolCall, result?: RunOperationResult): string | undefined {
  const { operation, arguments: args } = call;
  if (result?.isError) {
    return undefined;
  }
  if (operation.name === BUILD_FROM_MODULE) {
    return pageOf(asBuild(call), result);
  }
  const text = (key: string) => textArgument(args, key);
  switch (operation.name) {
    case 'save_dagboard':
    case 'get_dagboard':
    case ACCOUNT_TOOLS.open:
    case 'import_bundle': {
      const id = result?.made?.id ?? text('resource_id');
      return id === undefined ? undefined : dagboardPage(id);
    }
    case 'create_function': {
      const name = text('name');
      const id = result?.made?.id ?? (name === undefined ? undefined : `${PRIVATE_BUCKET}/${name}`);
      return id === undefined ? undefined : brickPage(id);
    }
    // The first brick it made, or else its first brick's
    case CREATE_FUNCTIONS: {
      const [name] = brickNames(args);
      const id = result?.made?.id ?? (name === undefined ? undefined : `${PRIVATE_BUCKET}/${name}`);
      return id === undefined ? undefined : brickPage(id);
    }
    // The dagboard it saved, or else the first brick it made; the dagboard it saves, before it runs
    case BUILD_DAGBOARD: {
      if (result?.made?.type === 'save_dagboard') {
        return dagboardPage(result.made.id);
      }
      const [name] = brickNames(args);
      const id = result?.made?.id ?? (name === undefined ? undefined : `${PRIVATE_BUCKET}/${name}`);
      if (result === undefined && args.dagboard !== null && typeof args.dagboard === 'object') {
        const dagboard = text('resource_id');
        return dagboard === undefined ? undefined : dagboardPage(dagboard);
      }
      return id === undefined ? undefined : brickPage(id);
    }
    case 'get_function':
    case 'call_function': {
      const id = text('function_id');
      return id === undefined ? undefined : brickPage(id);
    }
    case 'list_dagboards':
      return APP_LINKS.dashboards();
    default:
      return undefined;
  }
}

/**
 * The link that opens what `call` runs on in the app whose files are at `appBase`, such as
 * `https://dagboard.ai/`: its page (pageOf), or else the home, where the app's assistant takes
 * the request.
 */
export function appLink(call: ToolCall | undefined, appBase: string): string {
  const page = call === undefined ? undefined : pageOf(call);
  return new URL((page ?? APP_LINKS.home()).replace(/^\//, ''), appBase).href;
}

/** Where the data files of the import of `codeName` go, for the user to confirm with the import's start. */
export const dataFilesGo = (codeName: string, count: number): string =>
  t('put its {count, plural, one {data file} other {# data files}} in your workspace, under data/{folder}/, in place of any there.', {
    count,
    folder: importDataFolder(codeName),
  });

/**
 * What the call panel says once `call` ran: what start_import started, the Input or Viz Brick that
 * create_widget made, which has no page to open, the dagboard build_dagboard saved, or
 * import_bundle's report; undefined for any other call.
 */
export function doneSummary({ operation }: ToolCall, { output, isError, report }: RunOperationResult): string | undefined {
  if (isError) {
    return undefined;
  }
  if (operation.name === BUILD_DAGBOARD || operation.name === BUILD_FROM_MODULE) {
    return dagboardBuilt(output);
  }
  if (operation.name === 'create_widget') {
    return widgetMade(output);
  }
  if (operation.name === START_IMPORT) {
    return importStarted(output);
  }
  return report === undefined ? undefined : importReported(report);
}

// The Input or Viz Brick that create_widget made or changed, from its output
function widgetMade(output: string): string | undefined {
  try {
    const { status, kind, type, package: { name, version } } = JSON.parse(output) as { status: string; kind: string; type: string; package: { name: string; version: string } };
    return t('{status, select, changed {Changed the {brick} {type} ({name} {version}).} other {Created the {brick} {type} ({name} {version}).}}', {
      status,
      brick: WIDGET_BRICKS[kind] ?? t('widget'),
      type,
      name,
      version,
    });
  } catch {
    return undefined;
  }
}

// The dagboard build_dagboard saved, from its output, or undefined when it saved none
function dagboardBuilt(output: string): string | undefined {
  try {
    const { saved, resource_id: name } = JSON.parse(output) as { saved?: boolean; resource_id?: string };
    return saved === true && typeof name === 'string' ? t('Built the dagboard {name}.', { name }) : undefined;
  } catch {
    return undefined;
  }
}

// The code that start_import started importing, and where its data files went, from its output
function importStarted(output: string): string | undefined {
  try {
    const { files } = JSON.parse(output) as { files: { name: string; path: string | null }[] };
    const [code, ...data] = files;
    const folder = data[0]?.path?.slice(0, data[0].path.lastIndexOf('/'));
    if (code === undefined) {
      return undefined;
    }
    return data.length === 0
      ? t('Importing {name}.', { name: code.name })
      : t('Importing {name}, with {count, plural, one {# data file} other {# data files}} in data/{folder}/.', {
        name: code.name,
        count: data.length,
        folder: folder ?? '',
      });
  } catch {
    return undefined;
  }
}

// import_bundle's report: the dagboard it imported, what became of the code's steps, its checks and
// the packages no runtime has
function importReported({ dagboard, map, checks, missingPackages }: ConvertCodeReport): string {
  const count = (status: string) => checks.filter((check) => check.status === status).length;
  const unchecked = count('unchecked');
  const leftOut = map.filter(({ bricks, widgets }) => bricks.length === 0 && widgets.length === 0).length;
  const steps = map.length === 0
    ? undefined
    : t('Of its {steps, plural, one {# step} other {# steps}}, {bricks} became bricks and {leftOut, plural, one {# was} other {# were}} left out.', {
      steps: map.length,
      bricks: map.filter(({ bricks }) => bricks.length > 0).length,
      leftOut,
    });
  const checked = checks.length === 0
    ? t('It has no outputs to check.')
    : t("Of its {checks, plural, one {# check} other {# checks}}, {matched} matched, {differed} differed and {unchecked, plural, one {# wasn't} other {# weren't}} checked.", {
      checks: checks.length,
      matched: count('matched'),
      differed: count('differed'),
      unchecked,
    });
  const packages = missingPackages.length === 0 ? undefined : t('It needs packages no runtime has: {packages}.', { packages: missingPackages.join(', ') });
  return [t('{name} is imported.', { name: dagboard }), steps, checked, packages].filter((line) => line !== undefined).join(' ');
}

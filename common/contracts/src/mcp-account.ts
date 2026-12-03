// The hosted MCP endpoint's account tools: the dagboards a signed-in user keeps
// in their dagboard.ai account, on the account service's storage, which the endpoint
// at api.dagboard.ai/mcp serves beside @micro-quant/mcp's tools. Both ends read these contracts: the
// account service's endpoint, and the app in the AI client's frame (singleuser/client/app, "In an
// AI client's frame").
// - The model lists and opens them: the endpoint answers both itself, from the account. Opening one
//   also gives the frame the dagboard and the user's own bricks it uses (`opened`), which the app
//   loads into the frame's workspace and shows, ready to compute.
// - The model saves one with save_dagboard, whose answer from the hosted endpoint says it goes to
//   the account too (`account`), and renames or deletes one with these tools. Each is a write, which
//   runs only once the user confirms it in the frame: the app then calls the matching app-only tool
//   (ACCOUNT_APP_TOOLS), which the client passes to the endpoint, and which writes to the account.
//   A save writes the dagboard's file and those of the user's own bricks it uses, in the
//   workspace's repo layout (repo-layout.ts), so the dagboard opens at dagboard.ai with them.
// - Dagboards and bricks go by their names as people see them, as the AI operations name them:
//   a dagboard's resource_id is its title, and a brick of the user's own is its module path.
import type { Operation } from './ai.ts';

/** The model's account tools, which only the hosted endpoint has. */
export const ACCOUNT_TOOLS = {
  list: 'list_account_dagboards',
  open: 'open_account_dagboard',
  rename: 'rename_account_dagboard',
  delete: 'delete_account_dagboard',
} as const;

/** The app-only tools that apply a write the user confirmed in the frame, which the model never sees. */
export const ACCOUNT_APP_TOOLS = {
  save: 'account_save_dagboard',
  rename: 'account_rename_dagboard',
  delete: 'account_delete_dagboard',
} as const;

/** The most of the user's own bricks a save writes with a dagboard. */
export const MAX_ACCOUNT_BRICKS = 200;

const RESOURCE_ID = {
  type: 'string',
  description: "The dagboard's name in the user's dagboard.ai account, as list_account_dagboards gives it, such as prices.",
};

/** The model's account tools, as AI operations, which the endpoint lists and the frame runs. */
export const ACCOUNT_OPERATIONS: readonly Operation<string>[] = [
  {
    name: ACCOUNT_TOOLS.list,
    title: 'List your saved dagboards',
    description:
      "List the dagboards saved in the user's dagboard.ai account, which they open at dagboard.ai and in any conversation, on any device. " +
      'Use this when the user asks what dagboards they have, or names one you need the exact name of. The result is {"dagboards": [...]}, their names. ' +
      'When the account keeps several workspace folders, it also gives "folder", the one the dagboards are in, the most recently changed, and "other_folders": tell the user which folder you read.',
    writes: false,
    gatewayMethods: [],
    implementation: "The hosted endpoint answers it from the account's workspace folder: the titles of its dagboards' .dgb files.",
    inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
    outputSchema: {
      type: 'object',
      properties: { dagboards: { type: 'array', items: { type: 'string' } }, folder: { type: 'string' }, other_folders: { type: 'array', items: { type: 'string' } } },
      required: ['dagboards'],
    },
  },
  {
    name: ACCOUNT_TOOLS.open,
    title: 'Open a saved dagboard',
    description:
      "Open one dagboard from the user's dagboard.ai account, by its name: the app shows it in the conversation with the user's own bricks it uses, ready to compute, " +
      'and the result is the full dagboard as protobuf JSON, as the Dagboards instructions describe. Use this before explaining or changing a saved dagboard, ' +
      'and save the changes with save_dagboard under the same name.',
    writes: false,
    gatewayMethods: [],
    implementation: "The hosted endpoint reads the dagboard's .dgb file and its own bricks' .py files from the account, and gives the frame both.",
    inputSchema: { type: 'object', properties: { resource_id: RESOURCE_ID }, required: ['resource_id'], additionalProperties: false },
    outputSchema: { type: 'object', description: 'mq.dagboard.Dagboard as protobuf JSON.' },
  },
  {
    name: ACCOUNT_TOOLS.rename,
    title: 'Rename a saved dagboard',
    description:
      "Rename one dagboard in the user's dagboard.ai account. It runs once the user confirms it in the app. Use this only when the user asks to rename a dagboard. " +
      'new_resource_id must not be the name of another of their dagboards.',
    writes: true,
    gatewayMethods: [],
    implementation: "Once the user confirms it, the frame calls account_rename_dagboard, which moves the dagboard's .dgb file, and its results', to the new name's.",
    inputSchema: {
      type: 'object',
      properties: { resource_id: RESOURCE_ID, new_resource_id: { type: 'string', description: "The dagboard's new name." } },
      required: ['resource_id', 'new_resource_id'],
      additionalProperties: false,
    },
    outputSchema: { type: 'object', properties: { status: { type: 'string', const: 'renamed' }, resource_id: { type: 'string' } }, required: ['status', 'resource_id'] },
  },
  {
    name: ACCOUNT_TOOLS.delete,
    title: 'Delete a saved dagboard',
    description:
      "Delete one dagboard from the user's dagboard.ai account, everywhere they open it. It runs once the user confirms it in the app, and can't be undone. " +
      'Use this only when the user clearly asks to delete a dagboard. The bricks it uses stay.',
    writes: true,
    gatewayMethods: [],
    implementation: "Once the user confirms it, the frame calls account_delete_dagboard, which removes the dagboard's .dgb file, and its results'.",
    inputSchema: { type: 'object', properties: { resource_id: RESOURCE_ID }, required: ['resource_id'], additionalProperties: false },
    outputSchema: { type: 'object', properties: { status: { type: 'string', const: 'deleted' }, resource_id: { type: 'string' } }, required: ['status', 'resource_id'] },
  },
];

/** The account tool named `name`, or undefined. */
export const accountOperation = (name: string): Operation<string> | undefined => ACCOUNT_OPERATIONS.find((operation) => operation.name === name);

/** An app-only tool, as the endpoint lists it. */
export interface AccountAppTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const BRICKS = {
  type: 'array',
  maxItems: MAX_ACCOUNT_BRICKS,
  description: "The user's own bricks the dagboard uses, each by its name and with its code.",
  items: {
    type: 'object',
    properties: { name: { type: 'string' }, code: { type: 'string' } },
    required: ['name', 'code'],
    additionalProperties: false,
  },
};

/** The app-only tools, which the frame calls once the user confirmed the write. */
export const ACCOUNT_APP_TOOL_LIST: readonly AccountAppTool[] = [
  {
    name: ACCOUNT_APP_TOOLS.save,
    title: 'Save a dagboard to your account',
    description: "Saves the dagboard, and the user's own bricks it uses, to their dagboard.ai account, once they confirmed save_dagboard in the app.",
    inputSchema: {
      type: 'object',
      properties: { resource_id: RESOURCE_ID, dagboard_json: { type: 'string' }, bricks: BRICKS },
      required: ['resource_id', 'dagboard_json', 'bricks'],
      additionalProperties: false,
    },
  },
  {
    name: ACCOUNT_APP_TOOLS.rename,
    title: 'Rename a dagboard in your account',
    description: 'Renames the dagboard in their dagboard.ai account, once they confirmed rename_account_dagboard in the app.',
    inputSchema: ACCOUNT_OPERATIONS[2]!.inputSchema,
  },
  {
    name: ACCOUNT_APP_TOOLS.delete,
    title: 'Delete a dagboard from your account',
    description: 'Deletes the dagboard from their dagboard.ai account, once they confirmed delete_account_dagboard in the app.',
    inputSchema: ACCOUNT_OPERATIONS[3]!.inputSchema,
  },
];

/** A brick of the user's own that a dagboard uses: its name, its module path, and its code. */
export interface AccountBrick {
  name: string;
  code: string;
}

/** A dagboard in the account with the user's own bricks it uses: what opening one gives the frame, and what a save writes. */
export interface AccountDagboard {
  resource_id: string;
  /** The dagboard as protobuf JSON, its bricks named as people see them. */
  dagboard_json: string;
  bricks: AccountBrick[];
}

/**
 * What the hosted endpoint adds to its answer's structuredContent (EndpointAnswer in mcp-app.ts):
 * `account` on each, so the frame saves to the account too, and the dagboard it opened.
 */
export interface AccountAnswer {
  account: true;
  opened?: AccountDagboard;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** `value` as an AccountDagboard, or undefined when it isn't one. */
export function readAccountDagboard(value: unknown): AccountDagboard | undefined {
  if (!isObject(value)) return undefined;
  const { resource_id: resourceId, dagboard_json: dagboardJson, bricks } = value;
  if (typeof resourceId !== 'string' || resourceId === '' || typeof dagboardJson !== 'string' || !Array.isArray(bricks) || bricks.length > MAX_ACCOUNT_BRICKS) return undefined;
  const read: AccountBrick[] = [];
  for (const brick of bricks) {
    if (!isObject(brick) || typeof brick.name !== 'string' || brick.name === '' || typeof brick.code !== 'string') return undefined;
    read.push({ name: brick.name, code: brick.code });
  }
  return { resource_id: resourceId, dagboard_json: dagboardJson, bricks: read };
}

/** The account's part of an answer's structuredContent, or undefined when it's not the hosted endpoint's. */
export function readAccountAnswer(structured: unknown): AccountAnswer | undefined {
  if (!isObject(structured) || structured.account !== true) return undefined;
  const opened = structured.opened === undefined ? undefined : readAccountDagboard(structured.opened);
  return { account: true, ...(opened !== undefined && { opened }) };
}

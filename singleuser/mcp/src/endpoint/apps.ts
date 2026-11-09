// The keys of the MCP Apps extension and of ChatGPT's Apps SDK: whether a client shows apps, and
// what ChatGPT reads beside the UI resource.
import { APP_RESOURCE_MIME_TYPE } from '@microquant/contracts/mcp-app';

/** ChatGPT's status lines while it calls a tool that shows the app, and once it has, which a client that doesn't read them ignores. */
export const CHATGPT_TOOL_META = {
  'openai/toolInvocation/invoking': 'Opening dagboard.ai…',
  'openai/toolInvocation/invoked': 'Opened dagboard.ai',
} as const;

/** What the UI resource is, for ChatGPT's model (`openai/widgetDescription`), so it doesn't describe what the app shows. */
export const WIDGET_DESCRIPTION =
  "dagboard.ai's app, which runs the call in the user's browser and tells you what came of it once it has run, " +
  "or, where it can't run in this client, gives you the link to dagboard.ai to give the user.";

/** The MCP Apps extension's id, under which a client says in `initialize` that it shows apps. */
export const UI_EXTENSION = 'io.modelcontextprotocol/ui';

/** Whether a client with these `initialize` capabilities shows MCP apps, as the MCP Apps extension has it say. */
export function showsApps(capabilities: unknown): boolean {
  const ui = (capabilities as { extensions?: Record<string, { mimeTypes?: unknown }> } | undefined)?.extensions?.[UI_EXTENSION];
  return Array.isArray(ui?.mimeTypes) && ui.mimeTypes.includes(APP_RESOURCE_MIME_TYPE);
}

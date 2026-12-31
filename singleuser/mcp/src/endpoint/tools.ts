// The operations as MCP tools, and read_instructions' answer, which the endpoint gives itself.
import type { Operation } from '@microquant/contracts/ai';
import { APP_RESOURCE_URI, APP_VARIANTS, BUILD_DAGBOARD, BUILD_FROM_MODULE, DATA_FILE_WRITES, endpointInstructions, READ_INSTRUCTIONS, readOnlyInApp } from '@microquant/contracts/mcp-app';
import { CHATGPT_TOOL_META } from './apps.ts';

// The operations that run bricks, which may reach hosts outside the app
const OPEN_WORLD = new Set(['call_function', 'probe_url', 'compute_dag']);
// The writes that may replace what's there: create_function never overwrites a brick, the
// import's data files replace any at their paths, create_widget a widget it made before, and
// build_dagboard and build_from_module save a dagboard as save_dagboard does
const DESTRUCTIVE = new Set(['save_dagboard', ...DATA_FILE_WRITES, 'create_widget', BUILD_DAGBOARD, BUILD_FROM_MODULE]);

/**
 * An operation as an MCP tool, as common/contracts/ai/README.md maps it, which the app renders,
 * but read_instructions, which the endpoint answers itself, so the client shows no app for it.
 */
export function toolOf(operation: Operation<string>): Record<string, unknown> {
  const { name, title, description, inputSchema } = operation;
  const readOnly = readOnlyInApp(operation);
  return {
    name,
    title,
    description,
    inputSchema,
    // No outputSchema: the answer is the app's call, not the operation's output, which the model
    // gets from the app, or read_instructions' Markdown
    annotations: {
      readOnlyHint: readOnly,
      openWorldHint: OPEN_WORLD.has(name),
      ...(!readOnly && { destructiveHint: DESTRUCTIVE.has(name) }),
    },
    ...(name !== READ_INSTRUCTIONS && { _meta: { ui: { resourceUri: APP_RESOURCE_URI }, ...CHATGPT_TOOL_META } }),
  };
}

// read_instructions' answer: the sections' Markdown as the one text item, or why it can't give them
export function instructionsAnswer(args: Record<string, unknown>): Record<string, unknown> {
  const { sections = null } = args;
  if (sections !== null && (!Array.isArray(sections) || sections.some((id) => typeof id !== 'string'))) {
    return { content: [{ type: 'text', text: 'sections must be null, or a list of section ids.' }], isError: true };
  }
  try {
    return { content: [{ type: 'text', text: endpointInstructions(sections as string[] | null, APP_VARIANTS) }], isError: false };
  } catch (error) {
    return { content: [{ type: 'text', text: (error as Error).message }], isError: true };
  }
}

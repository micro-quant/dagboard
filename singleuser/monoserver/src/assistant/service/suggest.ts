// Suggest Code's side of the assistant: the tools the model answers with, and the readers that
// take the brick it suggested from its reply.

import { withLinkBrickKind } from '@microquant/contracts/assistant';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { textOf, toolCallsOf, type EngineMessage, type EngineTool } from '../engine.ts';
import { TOOLS } from './chat.ts';

// Suggest Code answers with this tool, which gives the brick's name and code in one call
export const SUGGEST_TOOL: EngineTool = {
  name: 'suggest_code',
  description: 'Gives the user the brick you wrote: its name and its complete code.',
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'A short name for the brick, in a few words.' },
      code: { type: 'string', description: "The brick's complete source code, following the Bricks instructions." },
    },
    required: ['name', 'code'],
    additionalProperties: false,
  },
};

// A Link Brick's Suggest Code tries the API first with this operation, as the chat does
export const PROBE_TOOL = TOOLS.find(({ name }) => name === 'probe_url')!;
// How many times the model may answer in a Link Brick's Suggest Code: a few probes, then the code
export const LINK_BRICK_TURNS = 8;

// The brick that a suggest_code call gives, or an error the model reads for a call with no code
export function suggestCall(args: unknown): { name: string; code: string } {
  const { name, code } = (args ?? {}) as { name?: unknown; code?: unknown };
  if (typeof code !== 'string' || code.trim() === '') {
    throw new Error("code must be the brick's complete code");
  }
  return { name: typeof name === 'string' ? name : '', code };
}

// A Link Brick's suggestion, with the brick_kind of the runtime's language
export function withKind({ name, code }: { name: string; code: string }, language: string | undefined): { name: string; code: string } {
  return { name, code: withLinkBrickKind(code, language) };
}

// The brick the model suggested: from its suggest_code call, or else from the first code block
// in its text, as faasd-central reads GPT's answer
export function suggestionOf(reply: EngineMessage): { name: string; code: string } {
  for (const { name, arguments: args } of toolCallsOf(reply)) {
    if (name === SUGGEST_TOOL.name) {
      try {
        return suggestCall(args);
      } catch {
        // A call with no code: the code block, if any
      }
    }
  }
  const block = /```(.*?)```/s.exec(textOf(reply));
  if (block === null) {
    throw new RpcError(Code.INTERNAL, "The model didn't suggest any code. Try rephrasing the prompt.");
  }
  return { name: '', code: block[1].replace(/^python3?\n/i, '') };
}

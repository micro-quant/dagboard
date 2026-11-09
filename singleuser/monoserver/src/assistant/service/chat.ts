// The chat's side of the assistant: the system prompt and the tools the model may call when it
// answers a question, and the helpers that read the history a request resends and write the answer
// of a question that stopped.

import { createWidgets, instructionSections, instructionsMarkdown, operations as aiOperations } from '@microquant/contracts/ai';
import { refText } from '@microquant/contracts/names';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { JsonFields } from '../../request.ts';
import type { EngineTool } from '../engine.ts';
import type { ChatMessage, ChatOperation } from '../threads.ts';

/**
 * The system prompt: every instruction section, in order, and the create_widgets feature's, which
 * the single-user edition adds to its chat, since it installs widget packages.
 */
export const INSTRUCTIONS = instructionsMarkdown([...instructionSections, ...createWidgets.instructions].map(({ id }) => id));

/**
 * The instructions, with the app's language where it isn't English. The chat answers in it unless
 * the user writes in another. A task the app asks for in English, such as a conversion, names
 * `what` the user reads of its answers instead, which the model writes in the app's language
 * whatever the language of the app's messages and of the code. The pseudo-locale, en-XA, is English.
 */
export function instructionsIn(instructions: string, language: string | undefined, what?: string): string {
  if (language === undefined || language === 'en' || !/^[a-z]{2,3}$/.test(language)) {
    return instructions;
  }
  const name = new Intl.DisplayNames(['en'], { type: 'language' }).of(language) ?? language;
  const said = what === undefined
    ? `Answer in ${name}, unless the user writes in another language: then answer in theirs.`
    : `The user reads ${what} in the app, so write them in ${name}, though the app's messages to you are in English. Leave code, and the names in it, as they are.`;
  return `${instructions}\n\n# Language\n\nThe app is in ${name}. ${said}\n`;
}

export const TOOLS: readonly EngineTool[] = [...aiOperations, ...createWidgets.operations].map(({ name, description, inputSchema }) => ({
  name, description, inputSchema,
}));

// What each operation that writes made, as the stopped answer names it
const MADE: Record<string, string> = { create_function: 'the Logic Brick', save_dagboard: 'the dagboard', create_widget: 'the widget' };

/**
 * The answer of a question that stopped, for `reason` when there's one for people, after its
 * operations made something: what it made, by the names people see, which the next question's
 * model reads in the thread. ai-assistant's chat.go writes the same.
 */
export function stoppedText(reason: string | undefined, operations: readonly ChatOperation[]): string {
  const made = [...new Set(operations.map(({ type, id }) => `${MADE[type] ?? type} \`${type === 'create_widget' ? id : shownRef(id)}\``))];
  const list = made.length === 1 ? made[0] : `${made.slice(0, -1).join(', ')} and ${made.at(-1)}`;
  const why = reason === undefined || reason.trim() === '' ? '' : `\n\nWhy it stopped: ${reason}`;
  return `I stopped before I finished, after I made ${list}. Ask me to go on from there.${why}`;
}

// A stored id as people see it, or as it is when it doesn't read
function shownRef(id: string): string {
  try {
    return refText(id);
  } catch {
    return id;
  }
}

// Whether the thread's last message is the user's question, with no answer after it
export function repeats(messages: readonly ChatMessage[], question: string): boolean {
  const last = messages.at(-1);
  return last?.role === 'user' && last.content === question;
}

// AskQuestionRequest.history: the roles and text of a thread the app resends
export function historyOf(req: JsonFields): { role: string; content: string }[] {
  const history = req.value('history') ?? [];
  if (!Array.isArray(history)) {
    throw new RpcError(Code.INVALID_ARGUMENT, 'AskQuestionRequest.history must be a list of messages');
  }
  return history.map((message, i) => {
    const fields = JsonFields.of(message, `AskQuestionRequest.history[${i}]`);
    return { role: fields.string('role'), content: fields.string('content') };
  });
}

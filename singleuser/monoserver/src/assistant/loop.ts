// The tool loop, as the multi-user edition's assistant service runs it: the model
// answers, or calls tools whose results go back to it, until it answers without calling any. Each
// tool gets three attempts in a row, where an attempt is a turn: the calls of one reply share one,
// so the model gets every error of a turn before it tries again. The chat (service.ts) and the conversion of code to import
// (../code-import/) run it, the conversion once for its coordinating agent and once per specialist,
// over one budget of model turns.

import { AI_KEY_ERROR_DOMAIN, AI_TOOLS_FAILED } from '@microquant/contracts/assistant';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { messageOf } from '../errors.ts';
import { AnswerTooLong, toolCallsOf, type ClearToolResults, type Effort, type Engine, type EngineMessage, type EnginePart, type EngineTool } from './engine.ts';
import { errorInfo } from './errors.ts';
import type { Meter } from './meter.ts';
import { UnknownOperation } from './operations.ts';

const MAX_TOOL_ATTEMPTS = 3;

// What the model reads after an answer cut off at the vendor's token limit, which the loop drops:
// its tool calls may have lost part of their arguments, so none of them ran
const CUT_OFF = 'Your last answer was cut off at the token limit, so none of its operations ran. Answer again in smaller steps: '
  + 'fewer operations in one answer, such as one or two bricks at a time, and shorter code or JSON in each.';

/** How many more times the model may answer, shared by the loops of one call. */
export class Turns {
  readonly max: number;
  private left: number;
  private readonly who: string;
  private readonly without: string;

  /**
   * @param max the most answers in all
   * @param who what stops when they run out, such as "The assistant"
   * @param without what it stops without, such as "an answer"
   */
  constructor(max: number, who: string, without: string) {
    this.max = max;
    this.left = max;
    this.who = who;
    this.without = without;
  }

  /** Takes a turn, or throws RESOURCE_EXHAUSTED when none is left. */
  take(): void {
    if (this.left <= 0) {
      throw new RpcError(Code.RESOURCE_EXHAUSTED, `${this.who} stopped after ${this.max} steps without ${this.without}`);
    }
    this.left--;
  }
}

/**
 * The loop stopped because the model's tool calls failed: one that doesn't exist, or one that
 * failed three times in a row. Its AI_TOOLS_FAILED tells the app its message is for people.
 */
export class ToolsFailed extends RpcError {
  constructor(message: string) {
    super(Code.INTERNAL, message, [errorInfo(AI_TOOLS_FAILED, AI_KEY_ERROR_DOMAIN)]);
    this.name = 'ToolsFailed';
  }
}

/** Thrown by a tool to stop the loop with `reason`, instead of telling the model the tool failed. */
export class StopLoop extends Error {
  readonly reason: unknown;

  constructor(reason: unknown) {
    super('the loop stopped');
    this.name = 'StopLoop';
    this.reason = reason;
  }
}

/** What a tool gives the model, and whether the loop ends once the model has it. */
export interface ToolOutcome {
  output: string;
  /** Ends the loop after this call, without asking the model again. */
  done?: boolean;
}

interface ToolLoop {
  engine: Engine;
  instructions: string;
  tools: readonly EngineTool[];
  /** The conversation so far, which the loop extends with each turn. */
  messages: EngineMessage[];
  /** The tool the model must call at each turn, by name. Default: the model chooses. */
  toolChoice?: string;
  /** The old tool results the vendor may clear as the conversation grows. Default: none. */
  clearToolResults?: ClearToolResults;
  /** The effort each of the model's turns may take. Default: the model's own. */
  effort?: Effort;
  /** Runs a tool the model called. Throws UnknownOperation for a tool that doesn't exist, or an Error whose message the model reads. */
  run(name: string, args: unknown): Promise<ToolOutcome>;
  turns: Turns;
  /** Counts what the model calls spend, and stops the loop at its limit. Default: none. */
  meter?: Meter;
  /** Names what stops in its errors, such as "The assistant". */
  who: string;
  signal: AbortSignal;
}

/**
 * Runs the loop until the model answers without calling a tool, or a tool's outcome is `done`.
 * Resolves to the model's last message, and whether a tool ended the loop. Rejects with the
 * signal's reason when it aborts, ToolsFailed when the model calls a tool that doesn't exist or
 * one fails three times in a row, a StopLoop's reason, RESOURCE_EXHAUSTED when the turns run
 * out, AnswerTooLong when two answers in a row are cut off at the vendor's token limit, and
 * SpendLimitReached when the meter's limit is reached. The first answer cut off is dropped, and the
 * model is asked again, for smaller steps, in another turn.
 */
export async function runToolLoop({ engine, instructions, tools, messages, toolChoice, clearToolResults, effort, run, turns, meter, who, signal }: ToolLoop): Promise<{
  last: EngineMessage;
  done: boolean;
}> {
  const failures = new Map<string, number>();
  let cutOff = false;
  for (;;) {
    signal.throwIfAborted();
    meter?.check();
    turns.take();
    let reply: EngineMessage;
    try {
      reply = await engine.reply({
        instructions, tools, messages, ...(toolChoice !== undefined && { toolChoice }), ...(clearToolResults !== undefined && { clearToolResults }), ...(effort !== undefined && { effort }), agent: who, signal,
      });
    } catch (err) {
      if (!(err instanceof AnswerTooLong)) {
        throw err;
      }
      meter?.add(err.usage);
      if (cutOff) {
        throw err;
      }
      cutOff = true;
      // The note goes after what the model last read, so the conversation it was sent stays as it
      // was, which keeps its cache, and models that check their earlier thinking accept it
      const last = messages.at(-1);
      const note: EnginePart = { type: 'text', text: CUT_OFF };
      if (last?.role === 'user') {
        messages[messages.length - 1] = { ...last, parts: [...last.parts, note] };
      } else {
        messages.push({ role: 'user', parts: [note] });
      }
      continue;
    }
    cutOff = false;
    meter?.add(reply.usage);
    messages.push(reply);
    const calls = toolCallsOf(reply);
    if (calls.length === 0) {
      return { last: reply, done: false };
    }
    const results: EnginePart[] = [];
    let done = false;
    // The tools that succeeded and failed in this turn: a failure counts once per turn, and a
    // success ends a tool's failures in a row unless another of its calls failed
    const succeeded = new Set<string>();
    const failed = new Set<string>();
    for (const { id, name, arguments: args } of calls) {
      signal.throwIfAborted();
      try {
        const outcome = await run(name, args);
        succeeded.add(name);
        results.push({ type: 'tool_result', callId: id, output: outcome.output.trim() === '' ? 'Success' : outcome.output, isError: false });
        if (outcome.done) {
          done = true;
          break;
        }
      } catch (err) {
        if (signal.aborted) {
          throw signal.reason;
        }
        if (err instanceof StopLoop) {
          throw err.reason;
        }
        if (err instanceof UnknownOperation) {
          throw new ToolsFailed(`${who} stopped: the model asked for an operation that doesn't exist, ${name}`);
        }
        failed.add(name);
        const remaining = MAX_TOOL_ATTEMPTS - ((failures.get(name) ?? 0) + 1);
        if (remaining <= 0) {
          throw new ToolsFailed(`${who} stopped after ${name} failed ${MAX_TOOL_ATTEMPTS} times: ${messageOf(err)}`);
        }
        results.push({
          type: 'tool_result', callId: id, isError: true,
          output: `tool "${name}" failed: ${messageOf(err)}. Correct the tool arguments and try again; ${remaining} retry attempt(s) remaining for this tool`,
        });
      }
    }
    for (const name of succeeded) {
      if (!failed.has(name)) {
        failures.delete(name);
      }
    }
    for (const name of failed) {
      failures.set(name, (failures.get(name) ?? 0) + 1);
    }
    messages.push({ role: 'user', parts: results });
    if (done) {
      return { last: reply, done };
    }
  }
}

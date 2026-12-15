// A new brick's run on its fixtures, which create_function's answer carries in the app's own
// conversion (../../code-import/conversion.ts) and in an AI client's calls (../operation-service.ts),
// so that checking a brick takes no call of its own. It runs the brick as call_function would, on
// its module's input_fixtures, so the run reaches the model summarised as call_function's answer
// does, each column to its first rows. A run that fails, or a brick that can't run, doesn't fail
// the create: the brick exists, and the answer says why it couldn't run, so the model fixes the
// brick rather than creating it again under a name it already has. A cancelled call stops the run.

import { messageOf } from '../../errors.ts';
import type { Args } from './args.ts';
import type { OperationResult } from '../operations.ts';

/** Runs an operation for the model, as Operations.run does. */
export interface RunOperation {
  run(name: string, args: unknown, org: string, signal: AbortSignal): Promise<OperationResult>;
}

/** A brick that create_function made: its answer, and the brick's name, as the other operations take it. */
export interface CreatedBrick {
  created: Args;
  functionId: string;
}

/** The brick that create_function's answer `output` names, or undefined where it names none. */
export function createdBrick(output: string): CreatedBrick | undefined {
  let created: unknown;
  try {
    created = JSON.parse(output);
  } catch {
    return undefined;
  }
  if (created === null || typeof created !== 'object' || Array.isArray(created)) {
    return undefined;
  }
  const functionId = (created as Args).function_id;
  return typeof functionId === 'string' ? { created: created as Args, functionId } : undefined;
}

/**
 * create_function's answer for `brick`, with the brick's run on its fixtures: `fixtures_run`, as
 * call_function answers it, or `fixtures_run_failed`, why it couldn't run. Rejects only when
 * `signal` stops the call.
 */
export async function withFixturesRun(operations: RunOperation, { created, functionId }: CreatedBrick, org: string, signal: AbortSignal): Promise<string> {
  try {
    const inputs = await fixturesOf(operations, functionId, org, signal);
    const { output: ran } = await operations.run('call_function', { function_id: functionId, inputs_json: JSON.stringify(inputs) }, org, signal);
    return JSON.stringify({ ...created, fixtures_run: JSON.parse(ran) as unknown });
  } catch (err) {
    signal.throwIfAborted();
    return JSON.stringify({ ...created, fixtures_run_failed: `it couldn't run on its fixtures: ${messageOf(err)}` });
  }
}

// A brick's inputs' fixtures, from its module's input_fixtures, as call_function's inputs: an
// input with none takes its default
async function fixturesOf(operations: RunOperation, functionId: string, org: string, signal: AbortSignal): Promise<{ items: { name: string; value: unknown }[] }> {
  const { output } = await operations.run('get_function', { function_id: functionId }, org, signal);
  const { metadata } = JSON.parse(output) as { metadata?: { inputs?: { name?: string; spec?: { fixture?: unknown } }[] } };
  const items = (metadata?.inputs ?? []).flatMap(({ name, spec }) => (name === undefined || spec?.fixture === undefined ? [] : [{ name, value: spec.fixture }]));
  return { items };
}

// create_functions, which only an MCP app offers: several bricks in one call, which the user
// confirms once. Each brick is created by create_function's own run, so its name's refs, its
// refusal of a name the user's bricks already have and its answer are create_function's. Bad
// arguments create nothing; past them, one brick's failure doesn't stop the others. The answer
// opens with how many bricks were created and names each that failed, so a model that reads only
// its first line doesn't go on to use a brick that doesn't exist.

import { MAX_BATCH_BRICKS } from '@microquant/contracts/mcp-app';
import { messageOf } from '../../errors.ts';
import type { Args } from './args.ts';
import type { ChatOperation } from '../threads.ts';

/** One brick of the batch: create_function's arguments. */
export interface BatchBrick {
  name: string;
  code: string;
  runtime: string;
}

/** What create_function's run gives for one brick: its output, and the brick it made. */
export type CreateBrick = (brick: BatchBrick) => Promise<{ output: string; operation?: ChatOperation }>;

/** create_functions' answer: whether any brick failed, and the first brick it made, which the app opens. */
export interface BatchResult {
  output: string;
  isError: boolean;
  made?: ChatOperation;
}

const FIELDS = ['name', 'code', 'runtime'] as const;

/** The bricks that `args` gives, or an Error that says which rule they break, for the model. */
export function batchBricks(args: Args): BatchBrick[] {
  const { bricks } = args;
  if (!Array.isArray(bricks)) {
    throw new Error('bricks must be a list of bricks, each {name, code, runtime}');
  }
  if (bricks.length === 0) {
    throw new Error(`bricks holds no brick: give 1 to ${MAX_BATCH_BRICKS}`);
  }
  if (bricks.length > MAX_BATCH_BRICKS) {
    throw new Error(`bricks holds ${bricks.length} bricks, more than the ${MAX_BATCH_BRICKS} one call creates: create the others in another call`);
  }
  const names = new Set<string>();
  return bricks.map((brick: unknown, i) => {
    if (brick === null || typeof brick !== 'object' || Array.isArray(brick)) {
      throw new Error(`bricks[${i}] must be a brick, {name, code, runtime}`);
    }
    const fields = brick as Record<string, unknown>;
    const name = typeof fields.name === 'string' && fields.name.trim() !== '' ? fields.name : undefined;
    for (const field of FIELDS) {
      const value = fields[field];
      if (typeof value !== 'string' || value.trim() === '') {
        throw new Error(`bricks[${i}]${name === undefined ? '' : ` (${name})`} has no ${field}: each brick needs a name, code and a runtime, each a string`);
      }
    }
    if (names.has(name!)) {
      throw new Error(`two bricks are named ${name}: give each brick a name of its own`);
    }
    names.add(name!);
    return { name: name!, code: fields.code as string, runtime: fields.runtime as string };
  });
}

/**
 * Creates each of `bricks` with `create`, in order, going on past a brick that fails, unless
 * `signal` stops the call. Its answer gives a summary first, then each brick's result in order:
 * its name and create_function's output, or status failed and create_function's refusal.
 */
export async function createFunctions(bricks: readonly BatchBrick[], create: CreateBrick, signal: AbortSignal): Promise<BatchResult> {
  const results: Record<string, unknown>[] = [];
  let made: ChatOperation | undefined;
  for (const brick of bricks) {
    try {
      const { output, operation } = await create(brick);
      results.push({ name: brick.name, ...(JSON.parse(output) as Record<string, unknown>) });
      made ??= operation;
    } catch (err) {
      signal.throwIfAborted();
      results.push({ name: brick.name, status: 'failed', error: messageOf(err) });
    }
  }
  const failed = results.filter(({ status }) => status === 'failed').map(({ name }) => String(name));
  return {
    output: JSON.stringify({ summary: summaryOf(bricks.length, failed), results }),
    isError: failed.length > 0,
    ...(made !== undefined && { made }),
  };
}

// How many of `total` bricks were created, and which failed, by name
function summaryOf(total: number, failed: readonly string[]): string {
  if (failed.length === 0) {
    return total === 1 ? 'Created the brick.' : `Created all ${total} bricks.`;
  }
  const errors = `${failed.length === 1 ? "Its error is" : "Each one's error is"} in results.`;
  if (failed.length === total) {
    return `No brick was created: ${failed.length === 1 ? `${failed[0]} failed` : `all ${total} failed: ${failed.join(', ')}`}. ${errors}`;
  }
  return `Created ${total - failed.length} of ${total} bricks. Failed, so not created: ${failed.join(', ')}. ${errors}`;
}

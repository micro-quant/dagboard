// Runs the encoder vectors against a bridge. Each vector checks decoding, encoding or
// both: a brick declaring the vector's type gets its native value from its wire value, and a
// brick returning the native value sends the wire value. A vector without a wire value checks
// that encoding fails. A check that fails and is in the bridge's known failures doesn't fail the
// run, and one that passes although it's listed there is reported, so the list can shrink.

import { basename } from 'node:path';
import { canonical, valueDifferences } from '../compare.ts';
import type { EncoderBridge } from './bridge.ts';
import type { Direction } from './checker.ts';
import { canonicalNative } from './description.ts';
import { canonicalValue } from './protojson.ts';
import { checkName, DEFAULT_ENCODER_VECTORS, type EncoderVector, loadEncoderVectors, loadKnownFailures } from './vectors.ts';

interface EncoderRunOptions {
  /** The vectors folder. Default: vectors/encoder. */
  vectors?: string;
  /** Run only these vectors: ids such as `timestamps/timestamp-nanos`, or file names such as `timestamps`. */
  only?: string[];
  /** The bridge's known-failures file, if it has one. */
  known?: string;
  /** Where progress goes, a line at a time. Default: nowhere. */
  log?: (line: string) => void;
}

interface CheckResult {
  id: string;
  direction: Direction;
  /** Why the check failed. */
  failure?: string;
  /** The issue that tracks the check, when it's a known failure. */
  known?: string;
}

interface EncoderRunSummary {
  /** Every check, in run order. */
  results: CheckResult[];
  /** The checks that failed and aren't known failures, as `<id> <direction>`. */
  failed: string[];
  /** The known failures that failed. */
  knownFailed: string[];
  /** The known failures that passed. */
  nowPassing: string[];
  /** True when every check passed or is a known failure. */
  ok: boolean;
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const mismatch = (what: string, differences: string[]): string =>
  `${what}\n\n${differences.map((d) => `  ${d}`).join('\n')}`;

/** Runs one check. Resolves to why it failed, or to a note when it passed by failing. */
async function check(bridge: EncoderBridge, v: EncoderVector, direction: Direction): Promise<{ failure?: string; note?: string }> {
  if (direction === 'decode') {
    const answer = await bridge.decode(v.dataType, v.wire);
    if (!answer.ok) {
      return { failure: `Decoding failed: ${answer.message}` };
    }
    let native;
    try {
      native = canonicalNative(answer.value);
    } catch (err) {
      return { failure: `The checker brick's answer isn't a description: ${message(err)}` };
    }
    const differences = valueDifferences(v.native, native);
    return differences.length > 0 ? { failure: mismatch('Mismatching native value', differences) } : {};
  }
  const answer = await bridge.encode(v.dataType, v.native);
  if (v.wire === undefined) {
    if (answer.ok) {
      return { failure: `Encoded as ${canonical(answer.value)}, where encoding must fail` };
    }
    return answer.refused ? { note: `failed as expected: ${answer.message}` } : { failure: answer.message };
  }
  if (!answer.ok) {
    return { failure: `Encoding failed: ${answer.message}` };
  }
  let wire;
  try {
    wire = canonicalValue(answer.value);
  } catch (err) {
    return { failure: `The answer isn't a wire_types.Value: ${message(err)}` };
  }
  const differences = valueDifferences(v.wire, wire);
  return differences.length > 0 ? { failure: mismatch('Mismatching wire value', differences) } : {};
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Runs the vectors against `bridge`, one check at a time, in file and list order. */
export async function runEncoderVectors(bridge: EncoderBridge, options: EncoderRunOptions = {}): Promise<EncoderRunSummary> {
  const dir = options.vectors ?? DEFAULT_ENCODER_VECTORS;
  const log = options.log ?? (() => {});
  const all = loadEncoderVectors(dir);
  const known = options.known ? loadKnownFailures(options.known, all) : new Map<string, string>();
  const only = options.only?.length ? new Set(options.only) : undefined;
  const vectors = only ? all.filter((v) => only.has(v.id) || only.has(v.id.split('/')[0])) : all;
  if (only && vectors.length === 0) {
    throw new Error(`No vectors match ${[...only].join(' ')}`);
  }

  log(`Running ${only ? `encoder vectors [${[...only].join(' ')}]` : 'all encoder vectors'} in: ${dir}`);
  if (options.known) {
    log(`Known failures: ${options.known}${known.size === 0 ? ' (none)' : ''}`);
  }
  const tally: Tally = { results: [], failed: [], knownFailed: [], nowPassing: [] };
  for (const v of vectors) {
    for (const direction of v.directions) {
      await runCheck(bridge, v, direction, { known, knownFile: options.known, log }, tally);
    }
  }
  return summarize(bridge, tally, known, log);
}

/** The checks run so far, and the names of those that failed, failed as known failures, or pass while listed as known. */
type Tally = { results: CheckResult[]; failed: string[]; knownFailed: string[]; nowPassing: string[] };

/** What each check needs besides its vector: the known failures, by check name, and their file. */
type CheckContext = { known: Map<string, string>; knownFile?: string; log: (line: string) => void };

// Runs one check of a vector, and adds it to the tally
async function runCheck(bridge: EncoderBridge, v: EncoderVector, direction: Direction,
  { known, knownFile, log }: CheckContext, tally: Tally): Promise<void> {
  const name = checkName(v.id, direction);
  const issue = known.get(name);
  log(`> ${v.id}: ${direction}@${bridge.name}`);
  let outcome;
  try {
    outcome = await check(bridge, v, direction);
  } catch (err) {
    outcome = { failure: `The check failed: ${message(err)}` };
  }
  if (outcome.failure !== undefined) {
    log(issue ? `Known failure, ${issue}: ${outcome.failure}` : `\n${outcome.failure}\n`);
    (issue ? tally.knownFailed : tally.failed).push(name);
  } else {
    log(outcome.note ? `Ok (${outcome.note})` : 'Ok');
    if (issue) {
      log(`It passes, but it's listed as a known failure, ${issue}: remove it from ${basename(knownFile!)}`);
      tally.nowPassing.push(name);
    }
  }
  tally.results.push({ id: v.id, direction, ...(outcome.failure === undefined ? {} : { failure: outcome.failure }), ...(issue ? { known: issue } : {}) });
}

// Logs what the run found, and sums it up
function summarize(bridge: EncoderBridge, { results, failed, knownFailed, nowPassing }: Tally, known: Map<string, string>,
  log: (line: string) => void): EncoderRunSummary {
  log('\n*** Testing Done! ***\n');
  log(`Target: ${bridge.name}`);
  if (knownFailed.length > 0) {
    const issues = [...new Set(knownFailed.map((name) => known.get(name)!))].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
    log(`${plural(knownFailed.length, 'known failure', 'known failures')}, tracked in ${issues.join(' ')}`);
  }
  if (nowPassing.length > 0) {
    log(`${plural(nowPassing.length, 'known failure passes', 'known failures pass')} now: ${nowPassing.join(', ')}`);
  }
  const ran = results.length;
  if (failed.length === 1) {
    log(`There was 1/${ran} error, in ${failed[0]}`);
  } else if (failed.length > 1) {
    log(`There were ${failed.length}/${ran} errors, in ${failed.join(', ')}`);
  } else if (knownFailed.length > 0) {
    log(`No errors: ${ran - knownFailed.length}/${ran} checks were Ok, and the rest are known failures`);
  } else {
    log(`All ${ran} checks were Ok!`);
  }
  return { results, failed, knownFailed, nowPassing, ok: failed.length === 0 };
}

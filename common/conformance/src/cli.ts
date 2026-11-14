// The conformance command. From the repo root:
//   npm run conformance --workspace @microquant/conformance -- [--target <name>] [--fixtures <dir>] [<fixture number>...]
//   npm run conformance --workspace @microquant/conformance -- --vectors engine [--runs <n>] [--record] [<vector name>...]
//   npm run conformance --workspace @microquant/conformance -- --vectors encoder [--target bridge-core|bridge-core-pyodide] [<vector>...]
// A package with targets of its own, such as the multi-user edition's HTTP target,
// calls main() with a Command that adds them, the options they take and its own fixtures folder.

import { relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { FunctionServiceBridge } from './encoder/bridge.ts';
import { BridgeCorePyodideTarget } from './encoder/bridge-core-pyodide-target.ts';
import { BridgeCoreTarget } from './encoder/bridge-core-target.ts';
import { runEncoderVectors } from './encoder/run.ts';
import { DEFAULT_ENCODER_VECTORS, knownFailuresFile } from './encoder/vectors.ts';
import { runEngineVectors } from './engine-vectors.ts';
import { DEFAULT_FIXTURES } from './fixtures.ts';
import { run } from './runner.ts';
import type { Target } from './target.ts';

/** What a target's factory gets: the options its command read for its targets, and the log. */
type TargetOptions<O = object> = O & { log: (line: string) => void };

export type TargetFactory<O = object> = (options: TargetOptions<O>) => Target;

/** The values of a command's own options, as parseArgs read them, by name. */
export type OptionValues = Record<string, string | boolean | undefined>;

/**
 * A conformance command: its targets, the first of them the default, the options they take
 * besides the runner's, and its fixtures folder.
 */
export interface Command<O = object> {
  targets: Record<string, TargetFactory<O>>;
  /** The targets' options, as parseArgs takes them. */
  options?: ParseArgsOptionsConfig;
  /** Their lines in the help, under Options. */
  help?: string;
  /**
   * The targets' options, from their values, before the target is made. Throws a UsageError for
   * a bad value, which exits 2, or another error, which exits 1.
   */
  read?(values: OptionValues, run: { smoke: boolean; cwd: string }): O;
  /** The fixtures folder without --fixtures. Default: DEFAULT_FIXTURES. */
  fixtures?: string;
}

/** A bad argument: main() logs it and exits 2. */
export class UsageError extends Error {
  name = 'UsageError';
}

export const TARGETS: Record<string, TargetFactory> = {
  'bridge-core': () => new BridgeCoreTarget(),
  'bridge-core-pyodide': () => new BridgeCorePyodideTarget(),
};

/** This package's command: the bridge-core targets, and this package's fixtures. */
export const COMMAND: Command = { targets: TARGETS };

/** What a vector set's runner gets: the options its set takes. */
interface VectorSetOptions {
  vectors?: string;
  only: string[];
  runs?: number;
  record?: boolean;
  known?: string;
  log: (line: string) => void;
}

/** A vector set's runner. */
type VectorSet = (target: Target, options: VectorSetOptions) => Promise<{ ok: boolean }>;

/** The vector sets that --vectors runs, by name. */
const VECTORS: Record<string, VectorSet> = {
  engine: runEngineVectors,
  encoder: (target, { vectors = DEFAULT_ENCODER_VECTORS, only, known, log }) =>
    runEncoderVectors(new FunctionServiceBridge(target), {
      vectors, only, known: known ?? knownFailuresFile(target.bridge ?? 'faasd-worker', vectors), log,
    }),
};

const usage = ({ targets, help, fixtures = DEFAULT_FIXTURES }: { targets: object; help?: string; fixtures?: string }, cwd: string) => {
  const names = Object.keys(targets);
  return `Usage: npm run conformance -- [options] [<fixture number>...]
       npm run conformance -- --smoke [options]
       npm run conformance -- --vectors engine [options] [<vector name>...]
       npm run conformance -- --vectors encoder [options] [<vector>...]

Replays the mq-init fixtures, or the engine vectors, against a target and compares the answers
with the recorded ones. With fixture numbers or vector names, runs only those.

With --smoke, runs only the fixtures in <dir>/smoke.json, which read what a seeded stack holds and
change nothing, so they can run again on every release.

With --vectors encoder, runs the encoder vectors through the target's FunctionService instead,
with a checker brick for each type a vector declares. An encoder vector is <file>/<name>, such
as timestamps/timestamp-nanos, or a file's name for all its vectors. The bridge-core target runs
them against common/workers/py's bridge_core in a Python with its dependencies installed:
$CONFORMANCE_PYTHON, else python3. The bridge-core-pyodide target runs them against bridge_core
in Pyodide, in this process, after npm run fetch --workspace @microquant/bridge-core-pyodide.
Neither answers anything else.

Options:
  --target <name>          ${names.join(' or ')} (default: ${names[0]})
  --fixtures <dir>         the fixtures folder (default: ${relative(cwd, fixtures) || '.'})
  --skip-enterprise-only   skip the fixtures listed in <dir>/enterprise-only.json
                           (the default for a target without enterprise features)
  --smoke                  run only the fixtures in <dir>/smoke.json
${help ? `${help}\n` : ''}  --vectors <set>          run the vectors in vectors/<set> instead of the fixtures: ${Object.keys(VECTORS).join(' or ')}
  --vectors-dir <dir>      the vectors folder (default: common/conformance/vectors/<set>)
  --runs <n>               calls per engine vector (default: 1)
  --record                 write every distinct answer to each engine vector's file
  --known <file>           the bridge's known encoder failures (default: <dir>/known/<bridge>.json,
                           and the bridge is faasd-worker unless the target names another)
  -h, --help               show this help`;
};

/** What the arguments ask for, once they're checked. */
interface Request<O> {
  factory: TargetFactory<O>;
  /** The vector set to run, or none for the fixtures. */
  vectors?: VectorSet;
  vectorsDir?: string;
  runs?: number;
  known?: string;
  fixtures?: string;
  smoke: boolean;
}

/**
 * Runs `command` with `argv`, the arguments after the script name. Resolves to the exit code: 0
 * when every fixture or vector passed, or failed as a known failure, 1 when one failed or the run
 * couldn't start, 2 for bad arguments. Relative paths are taken from where npm was run.
 */
export async function main<O>(argv: string[], command: Command<O>,
  log: (line: string) => void = (line) => process.stderr.write(`${line}\n`),
  cwd: string = process.env.INIT_CWD || process.cwd()): Promise<number> {
  let args;
  try {
    args = parseArgs({ args: argv, allowPositionals: true, options: commandOptions(command) });
  } catch (err) {
    log(`${err instanceof Error ? err.message : String(err)}\n\n${usage(command, cwd)}`);
    return 2;
  }
  const values = args.values as OptionValues;
  const { positionals } = args;
  if (values.help) {
    log(usage(command, cwd));
    return 0;
  }
  const request = readRequest(values, positionals, command.targets);
  if (typeof request === 'string') {
    log(request);
    return 2;
  }
  let made: Target | undefined;
  try {
    const options = command.read?.(values, { smoke: request.smoke, cwd }) ?? ({} as O);
    made = request.factory({ ...options, log });
    const summary = await runRequest(made, request, command, values, positionals, cwd, log);
    return summary.ok ? 0 : 1;
  } catch (err) {
    log(err instanceof Error ? err.message : String(err));
    return err instanceof UsageError ? 2 : 1;
  } finally {
    await made?.close?.();
  }
}

// Runs what the arguments ask for against the target: a vector set, or the fixtures, with the
// fixture numbers or vector names in `only`, and their paths taken from `cwd`
function runRequest<O>(target: Target, request: Request<O>, command: Command<O>, values: OptionValues, only: string[],
  cwd: string, log: (line: string) => void): Promise<{ ok: boolean }> {
  const path = (p: string | undefined) => (p === undefined ? undefined : resolve(cwd, p));
  if (request.vectors) {
    return request.vectors(target, {
      vectors: path(request.vectorsDir),
      only,
      runs: request.runs,
      record: values.record === true,
      known: path(request.known),
      log,
    });
  }
  return run(target, {
    fixtures: path(request.fixtures) ?? command.fixtures,
    only,
    skipEnterpriseOnly: values['skip-enterprise-only'] === true || undefined,
    smoke: request.smoke || undefined,
    log,
  });
}

// The options parseArgs reads: the command's own, then the runner's
function commandOptions<O>(command: Command<O>): ParseArgsOptionsConfig {
  return {
    ...command.options,
    target: { type: 'string', default: Object.keys(command.targets)[0] },
    fixtures: { type: 'string' },
    'skip-enterprise-only': { type: 'boolean' },
    smoke: { type: 'boolean' },
    vectors: { type: 'string' },
    'vectors-dir': { type: 'string' },
    runs: { type: 'string' },
    record: { type: 'boolean' },
    known: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  };
}

// What the arguments ask for, or the line that says what's wrong with them
function readRequest<O>(values: OptionValues, positionals: readonly string[],
  targets: Record<string, TargetFactory<O>>): Request<O> | string {
  const string = (name: string) => {
    const value = values[name];
    return typeof value === 'string' ? value : undefined;
  };
  const target = string('target') ?? '';
  const smoke = values.smoke === true;
  const factory = Object.hasOwn(targets, target) ? targets[target] : undefined;
  if (!factory) return `Unknown target ${target}: use ${Object.keys(targets).join(' or ')}`;
  const set = string('vectors');
  const vectors = set === undefined ? undefined : Object.hasOwn(VECTORS, set) ? VECTORS[set] : null;
  if (vectors === null) return `Unknown vectors ${set}: use ${Object.keys(VECTORS).join(' or ')}`;
  const runs = values.runs === undefined ? undefined : Number(values.runs);
  if (runs !== undefined && (!Number.isInteger(runs) || runs < 1)) {
    return `--runs must be a whole number from 1, not ${String(values.runs)}`;
  }
  if (vectors !== VECTORS.engine && (runs !== undefined || values.record)) return '--runs and --record need --vectors engine';
  const known = string('known');
  if (vectors !== VECTORS.encoder && known !== undefined) return '--known needs --vectors encoder';
  const vectorsDir = string('vectors-dir');
  if (!vectors && vectorsDir !== undefined) return '--vectors-dir needs --vectors';
  if (smoke && (vectors || positionals.length > 0)) {
    return '--smoke runs the fixtures in smoke.json: leave out --vectors and fixture numbers';
  }
  return { factory, vectors, vectorsDir, runs, known, fixtures: string('fixtures'), smoke };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), COMMAND);
}

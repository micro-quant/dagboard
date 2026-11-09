// The engine vectors: DagService requests with fake bricks, each with every answer
// dagger gave it. Both DAG engines must give one of those answers: dagger through the API
// gateway, with the multi-user side's fake bricks, and single-user's
// TypeScript engine in process. Answers are compared with compare.ts's rules, as the
// fixtures' are. The vectors are data, in vectors/engine/<name>.json: see the README.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonical, errorDifferences, normalize, responseDifferences } from './compare.ts';
import { ADMIN, type Reply, type Target } from './target.ts';

/** vectors/engine, from this package's folder. */
export const DEFAULT_ENGINE_VECTORS = fileURLToPath(new URL('../vectors/engine', import.meta.url));

/** A fake brick: what faasd's GetFunction and Compute answer for its function id. */
export interface FakeBrick {
  /** Its FunctionMetadata, in protojson. Without it, GetFunction fails with NOT_FOUND. */
  metadata?: unknown;
  /** What Compute answers. Without it, a response with neither outputs nor an error. */
  result?: {
    /** The outputs: a ValueMap, in protojson. */
    outputs?: unknown;
    /** A brick error in place of outputs: a wire_types Error, in protojson. */
    error?: unknown;
    /** Returns the inputs it got as its outputs, an empty ValueMap when it got none. */
    echo?: boolean;
    /** Compute fails with INTERNAL and this message. */
    rpcError?: string;
    /** faasd LogEntry messages in protojson, returned with the outputs or the error. */
    logs?: unknown[];
  };
}

/** An answer a vector accepts: a response, or a gRPC error ({code, message, details}). */
export type Answer = { response: unknown } | { error: unknown };

export interface EngineVector {
  /** The file name without `.json`. */
  name: string;
  /** What the vector pins. A vector that pins a likely dagger bug says so. */
  about: string;
  /** The behaviour tags of the engines' known differences, such as Q-scope. */
  tags: string[];
  /** `mq.dag.DagService/<Method>` */
  method: string;
  /** The engine's typing: optimistic, dagger's default, unless false. */
  optimistic: boolean;
  /** The fake bricks the request uses, by function id. */
  bricks: Record<string, FakeBrick>;
  /**
   * A request sent first on every run, whose answer isn't compared. `"$before"` as the request's
   * knownComputationUuid stands for that answer's computationUuid.
   */
  before?: unknown;
  /** The request body, in protojson. */
  request: unknown;
  /** Every answer dagger gave, normalised. A target must give one of them. */
  answers: Answer[];
}

/** What a request's knownComputationUuid holds to name its vector's `before` answer. */
export const BEFORE = '$before';

/** What a target gets before a vector's calls (Target.prepareEngine). */
export interface EngineSetup {
  /** The vector's name. */
  name: string;
  bricks: Record<string, FakeBrick>;
  optimistic: boolean;
}

const isObject = (x: unknown): x is Record<string, unknown> =>
  x !== null && typeof x === 'object' && !Array.isArray(x);

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** The vector files in `dir`, by name. */
export function engineVectorFiles(dir: string): string[] {
  return readdirSync(dir).filter((name) => !name.startsWith('.') && name.endsWith('.json')).sort();
}

/** Loads one vector. Throws when it isn't valid JSON or lacks a field. */
function loadEngineVector(dir: string, file: string): EngineVector {
  const bad = (what: string) => new Error(`${file}: ${what}`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  } catch (err) {
    throw bad(message(err));
  }
  if (!isObject(raw)) {
    throw bad('not a JSON object');
  }
  const { about, tags = [], method, optimistic = true, bricks = {}, before, request, answers } = raw;
  if (typeof about !== 'string') {
    throw bad('"about" must be a string');
  }
  if (!Array.isArray(tags) || !tags.every((tag) => typeof tag === 'string')) {
    throw bad('"tags" must be a list of strings');
  }
  if (typeof method !== 'string' || !/^mq\.dag\.DagService\/\w+$/.test(method)) {
    throw bad('"method" must be mq.dag.DagService/<Method>');
  }
  if (typeof optimistic !== 'boolean') {
    throw bad('"optimistic" must be true or false');
  }
  if (!isObject(bricks) || !Object.values(bricks).every(isObject)) {
    throw bad('"bricks" must map function ids to objects');
  }
  if (before !== undefined && !isObject(before)) {
    throw bad('"before" must be an object');
  }
  if (!isObject(request)) {
    throw bad('"request" must be an object');
  }
  if (request.knownComputationUuid === BEFORE && before === undefined) {
    throw bad(`a knownComputationUuid of "${BEFORE}" needs "before"`);
  }
  if (!Array.isArray(answers)
    || !answers.every((a) => isObject(a) && Object.keys(a).length === 1 && ('response' in a || 'error' in a))) {
    throw bad('"answers" must be a list of {"response": ...} and {"error": ...}');
  }
  return {
    name: file.slice(0, -'.json'.length), about, tags, method, optimistic,
    bricks: bricks as Record<string, FakeBrick>, ...(before === undefined ? {} : { before }), request,
    answers: answers as Answer[],
  };
}

/** `request` with `"$before"` as its knownComputationUuid replaced by `uuid`. */
export function namingBefore(request: unknown, uuid: string): unknown {
  return isObject(request) && request.knownComputationUuid === BEFORE
    ? { ...request, knownComputationUuid: uuid }
    : request;
}


/** Every vector in `dir`. */
export function loadEngineVectors(dir: string = DEFAULT_ENGINE_VECTORS): EngineVector[] {
  return engineVectorFiles(dir).map((file) => loadEngineVector(dir, file));
}

/**
 * The fake bricks of all the vectors, by function id, as vector_bricks.py serves them. Throws
 * when two vectors give one function id different bricks.
 */
export function engineBricks(vectors: EngineVector[]): Record<string, FakeBrick> {
  const bricks: Record<string, FakeBrick> = {};
  const firstUse: Record<string, string> = {};
  for (const vector of vectors) {
    for (const [id, brick] of Object.entries(vector.bricks)) {
      if (Object.hasOwn(bricks, id) && canonical(bricks[id]) !== canonical(brick)) {
        throw new Error(`${firstUse[id]}.json and ${vector.name}.json give '${id}' different bricks`);
      }
      bricks[id] = brick;
      firstUse[id] ??= vector.name;
    }
  }
  return bricks;
}

/** An answer as the vectors store it: normalised, as the comparison sees it. */
function answerOf(reply: Reply): Answer {
  return reply.ok ? { response: normalize(reply.response) } : { error: normalize(reply.error) };
}

const mismatch = (what: string, differences: string[]): string =>
  `${what}\n\n${differences.map((d) => `  ${d}`).join('\n')}`;

/**
 * Which of `answers` the reply matches, with compare.ts's rules: responses after test.sh's
 * normalisation, errors by code and detail keys. Else why it matches none, against the closest.
 */
export function matchAnswer(answers: Answer[], reply: Reply): { index: number } | { failure: string } {
  if (answers.length === 0) {
    return { failure: 'No recorded answers: record them with --record' };
  }
  const candidates = answers.flatMap((answer, index) => {
    if (reply.ok && 'response' in answer) {
      return [{ index, differences: responseDifferences(answer.response, reply.response) }];
    }
    if (!reply.ok && 'error' in answer) {
      return [{ index, differences: errorDifferences(answer.error, reply.error) }];
    }
    return [];
  });
  if (candidates.length === 0) {
    return reply.ok
      ? { failure: `Missing Error: expected ${canonical((answers[0] as { error: unknown }).error)}` }
      : { failure: `Error: ${canonical(reply.error)}` };
  }
  const closest = candidates.reduce((a, b) => (b.differences.length < a.differences.length ? b : a));
  if (closest.differences.length === 0) {
    return { index: closest.index };
  }
  const what = reply.ok ? 'Mismatching Response' : 'Mismatching Error';
  return {
    failure: mismatch(candidates.length > 1
      ? `${what}, closest to answer ${closest.index + 1} of ${answers.length}`
      : what, closest.differences),
  };
}

interface EngineVectorOptions {
  /** The vectors folder. Default: vectors/engine. */
  vectors?: string;
  /** Run only the vectors with these names. */
  only?: string[];
  /** Calls per vector. Default: 1. */
  runs?: number;
  /** Write every distinct answer to each vector's file, in place of its answers. */
  record?: boolean;
  /** Where progress goes, a line at a time. Default: nowhere. */
  log?: (line: string) => void;
}

interface VectorResult {
  name: string;
  method: string;
  /** Why the vector failed. */
  failure?: string;
  /** Why the vector was skipped. */
  skipped?: string;
}

interface VectorSummary {
  /** Every vector considered, in run order. */
  results: VectorResult[];
  /** How many vectors ran, passed or failed. */
  ran: number;
  /** The names of the vectors that failed. */
  failed: string[];
  ok: boolean;
}

type Call = () => Promise<Reply>;

/**
 * A call of the vector's request, after its `before` when it has one. Throws when the request
 * names `before`'s answer and that answer is an error or has no computationUuid.
 */
function vectorCall(target: Target, vector: EngineVector): Call {
  const { method, before, request } = vector;
  if (before === undefined) {
    return () => target.call(method, request, ADMIN);
  }
  return async () => {
    const reply = await target.call(method, before, ADMIN);
    if (!isObject(request) || request.knownComputationUuid !== BEFORE) {
      return target.call(method, request, ADMIN);
    }
    if (!reply.ok) {
      throw new Error(`"before" got an error: ${canonical(reply.error)}`);
    }
    const uuid = isObject(reply.response) ? reply.response.computationUuid : undefined;
    if (typeof uuid !== 'string' || uuid === '') {
      throw new Error('"before" got no computationUuid');
    }
    return target.call(method, namingBefore(request, uuid), ADMIN);
  };
}

/** Checks `runs` answers. Resolves to why the vector failed, or undefined if it passed. */
async function check(target: Target, vector: EngineVector, call: Call, runs: number,
  log: (line: string) => void): Promise<string | undefined> {
  const matched: number[] = [];
  for (let run = 1; run <= runs; run++) {
    const result = matchAnswer(vector.answers, await call());
    const which = runs > 1 ? `Run ${run}: ` : '';
    if ('failure' in result) {
      return `${which}${result.failure}`;
    }
    if (target.deterministic && matched.length > 0 && result.index !== matched[0]) {
      return `${which}answer ${result.index + 1}, where run 1 gave answer ${matched[0] + 1}: `
        + `${target.name} must give the same answer on every run`;
    }
    matched.push(result.index);
  }
  const seen = [...new Set(matched)].sort((a, b) => a - b).map((i) => i + 1);
  const n = vector.answers.length;
  log(n === 1 ? 'Ok' : `Ok (answer${seen.length === 1 ? '' : 's'} ${seen.join(', ')} of ${n})`);
  return undefined;
}

/** Records every distinct answer of `runs` calls in the vector's file. */
async function record(vector: EngineVector, call: Call, runs: number, file: string,
  log: (line: string) => void): Promise<string | undefined> {
  const seen = new Map<string, Answer>();
  for (let run = 1; run <= runs; run++) {
    const answer = answerOf(await call());
    seen.set(canonical(answer), answer);
  }
  const answers = [...seen.keys()].sort().map((key) => seen.get(key)!);
  const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  const changed = canonical(raw.answers) !== canonical(answers);
  raw.answers = answers;
  writeFileSync(file, `${JSON.stringify(raw, null, 2)}\n`);
  log(`Recorded ${answers.length} answer${answers.length === 1 ? '' : 's'}${changed ? ', changed' : ''}`);
  return undefined;
}

/**
 * Runs the engine vectors against `target`, one at a time and in name order. Each vector's
 * request is sent `runs` times, each time after its `before`, and every answer must be one of the
 * vector's; a deterministic target must also give the same one every time. With `record`, the
 * answers are written to the vectors' files instead.
 */
export async function runEngineVectors(target: Target, options: EngineVectorOptions = {}): Promise<VectorSummary> {
  const dir = options.vectors ?? DEFAULT_ENGINE_VECTORS;
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    throw new Error(`Missing directory: ${dir}`);
  }
  const runs = options.runs ?? 1;
  if (!Number.isInteger(runs) || runs < 1) {
    throw new Error(`runs must be a whole number from 1, not ${runs}`);
  }
  const log = options.log ?? (() => {});
  const only = options.only?.length ? new Set(options.only) : undefined;

  const recording = options.record === true;
  log(`${recording ? 'Recording' : 'Running'} ${only ? `vectors [${[...only].join(' ')}]` : 'all vectors'} in: ${dir}`);
  const results: VectorResult[] = [];
  for (const file of engineVectorFiles(dir)) {
    const name = file.slice(0, -'.json'.length);
    if (only && !only.has(name)) {
      continue;
    }
    results.push(await runVector(target, dir, file, { runs, recording, log }));
  }
  for (const name of only ?? []) {
    if (!results.some((r) => r.name === name)) {
      const failure = `No such vector: ${name}.json`;
      log(`> ${name}\n\n${failure}\n`);
      results.push({ name, method: '', failure });
    }
  }
  return summarize(target, results, recording, log);
}

/** How runEngineVectors runs each vector. */
type VectorRun = { runs: number; recording: boolean; log: (line: string) => void };

// Loads one vector's file and runs it, or records its answers, unless the target skips it
async function runVector(target: Target, dir: string, file: string, { runs, recording, log }: VectorRun): Promise<VectorResult> {
  const name = file.slice(0, -'.json'.length);
  let vector: EngineVector;
  try {
    vector = loadEngineVector(dir, file);
  } catch (err) {
    const failure = `Can't load the vector: ${message(err)}`;
    log(`> ${name}\n\n${failure}\n`);
    return { name, method: '', failure };
  }
  const { method } = vector;
  const skipped = await target.prepareEngine?.({ name, bricks: vector.bricks, optimistic: vector.optimistic });
  if (skipped !== undefined) {
    log(`> ${name}: skipped, ${skipped}`);
    return { name, method, skipped };
  }
  log(`> ${name}: ${recording ? 'recording' : 'testing'} ${method}@${target.name}${runs > 1 ? `, ${runs} runs` : ''}`);
  let failure: string | undefined;
  try {
    const call = vectorCall(target, vector);
    failure = recording
      ? await record(vector, call, runs, join(dir, file), log)
      : await check(target, vector, call, runs, log);
  } catch (err) {
    failure = `The request failed: ${message(err)}`;
  }
  if (failure !== undefined) {
    log(`\n${failure}\n`);
  }
  return failure === undefined ? { name, method } : { name, method, failure };
}

// Logs what the run found, and sums it up
function summarize(target: Target, results: VectorResult[], recording: boolean, log: (line: string) => void): VectorSummary {
  const failed = results.filter((r) => r.failure !== undefined).map((r) => r.name);
  const ran = results.filter((r) => r.skipped === undefined).length;
  const skipped = results.length - ran;
  log(`\n*** ${recording ? 'Recording' : 'Testing'} Done! ***\n`);
  log(`Target: ${target.name}`);
  if (skipped > 0) {
    log(`Skipped ${skipped} vector${skipped === 1 ? '' : 's'}`);
  }
  if (failed.length === 1) {
    log(`There was 1/${ran} error, in vector ${failed[0]}`);
  } else if (failed.length > 1) {
    log(`There were ${failed.length}/${ran} errors, in vectors ${failed.join(' ')}`);
  } else if (recording) {
    log(`Recorded ${ran} vector${ran === 1 ? '' : 's'}`);
  } else {
    log(ran === 1 ? 'The vector was Ok!' : `All ${ran} vectors were Ok!`);
  }
  return { results, ran, failed, ok: failed.length === 0 };
}

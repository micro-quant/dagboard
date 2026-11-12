// The host on webR in Node, from what npm run test:slow fetches (@microquant/r-bridge's .webr/),
// called as the pool calls it, in a process in America/New_York: R's packages as the runtime
// catalogue lists them, a temporary brick's three methods, a library brick's packages, data
// files, interrupts, quit() and UTC.
//
// R's packages, the recommended ones and the bridge's, come from the same pinned
// files the assets hold, which packageAssets() downloads into the build's cache and lays out as the
// assets do, in packages/. webR mounts them from a path there, as it mounts them from a URL under
// the assets in the browser.

import { create, fromBinary, fromJson, type JsonValue, toBinary } from '@bufbuild/protobuf';
import { Code, RpcError } from '@microquant/contracts/rpc';
import {
  PUT_DATA_FILES, SIGINT, START_RUNTIME_WORKER, WORKER_COMPUTE, WORKER_COMPUTE_TMP_FN, WORKER_EXTRACT_TMP_FN_METADATA, WORKER_VALIDATE_SYNTAX,
} from '@microquant/contracts/runtime-worker';
import {
  ComputeTmpFnRequestSchema, ComputeWorkerRequestSchema, ExtractTmpFnMetadataRequestSchema, FunctionMetadataSchema, FunctionResponseSchema, type FunctionResponse,
} from '@microquant/contracts/shared/faasd';
import type { Value } from '@microquant/contracts/shared/wire_types';
import type { RLibrary } from '@microquant/r-bridge/library';
import { readBridgeSource, startWebR, type NodeWebR } from '@microquant/r-bridge/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { packageAssets } from '../build/packages.ts';
import { webrHost, type WebRHost, type WebRSession } from '../src/host.ts';
import { quitMessage } from '../src/quit.ts';
import { R_ASSET_PACKAGES, R_PACKAGES, R_VERSION } from '../src/runtime.ts';

// A library that declares MASS alone
const RLIB: RLibrary = {
  name: 'rlib', version: '0.1.0', packages: ['stats', 'MASS'], sources: [],
  bricks: [
    { path: 'ginv', code: "#' @return numeric\nhandle <- function() nrow(MASS::ginv(matrix(c(1, 2, 3, 4), 2)))" },
    { path: 'mixed', code: "#' @return numeric\nhandle <- function() {\n  library(nlme)\n  1\n}" },
    { path: 'lung', code: "#' @return numeric\nhandle <- function() {\n  data(lung, package = \"survival\")\n  nrow(lung)\n}" },
  ],
};

let webR: NodeWebR;
let host: WebRHost;
const interrupt = new Uint8Array(new SharedArrayBuffer(1));
const context = { metadata: {}, signal: new AbortController().signal };

beforeAll(async () => {
  const assets = packageAssets();
  host = webrHost({
    load: async () => {
      // The host mounts the bridge's packages itself, from the assets, as in the browser
      webR = await startWebR({ packages: false });
      return { webR: webR as unknown as WebRSession, bridge: readBridgeSource() };
    },
  });
  await host.unary(START_RUNTIME_WORKER, { assets, interrupt, rLibraries: [RLIB] }, context);
}, 300_000);

afterAll(() => webR?.close());

const call = (method: string, body: unknown) => host.unary(method, body, context);

async function compute(code: string, inputs: JsonValue[] = []): Promise<FunctionResponse> {
  const request = fromJson(ComputeTmpFnRequestSchema, {
    code,
    functionName: 'test.brick',
    withStdouterr: true,
    inputs: { items: inputs.map((value, i) => ({ name: `x${i + 1}`, value })) },
  });
  return fromBinary(FunctionResponseSchema, (await call(WORKER_COMPUTE_TMP_FN, toBinary(ComputeTmpFnRequestSchema, request))) as Uint8Array);
}

/** The brick's one output, which it must have computed. */
function output(response: FunctionResponse): Value['union'] {
  expect(response.union.case === 'error' ? response.union.value.message : undefined).toBeUndefined();
  const items = response.union.case === 'outputs' ? response.union.value.items : [];
  expect(items).toHaveLength(1);
  return items[0]!.value!.union;
}

/** Runs a brick of RLIB, as Compute runs a library's brick. */
const libraryBrick = async (functionId: string) => fromBinary(FunctionResponseSchema, (await call(WORKER_COMPUTE,
  toBinary(ComputeWorkerRequestSchema, create(ComputeWorkerRequestSchema, { request: { functionId }, withStdouterr: true })))) as Uint8Array);

const failure = async (promise: Promise<unknown>) => promise.then(() => undefined, (err: unknown) => err as RpcError);

describe('the webR host in Node', () => {
  // A test that mounts packages unpacks megabytes of archives into R and loads them: about 4 s for
  // survival with Matrix and lattice, or for nanotime with its own, on a dev machine, and more on CI's
  // runners, past Vitest's 5 s default
  const MOUNTS = 60_000;

  const mounted = async () => (await webR.evalRString('paste(.mq_packages$mounted(), collapse = ",")')).split(',').filter((name) => name !== '').sort();

  it('mounts a recommended package when a brick first loads it, with the ones R loads with it, and fits a model on it', async () => {
    expect(await mounted()).toEqual([]);
    const response = await compute(`#' @return data.frame(character, numeric)
handle <- function() {
  library(survival)
  fit <- coxph(Surv(time, status) ~ age + sex, data = lung)
  data.frame(term = names(coef(fit)), estimate = unname(coef(fit)))
}`);
    expect(output(response).case).toBe('dataframe');
    // survival imports Matrix, which imports lattice, so the host mounts those with it, and nothing else
    expect(await mounted()).toEqual(['Matrix', 'lattice', 'survival']);
  }, MOUNTS);

  it('mounts a package a brick reaches with pkg::fn, without a library() call', async () => {
    const scalar = output(await compute("#' @return numeric\nhandle <- function() nrow(MASS::ginv(matrix(c(1, 2, 3, 4), 2)))"));
    expect(scalar.case === 'scalar' && scalar.value.union).toEqual({ case: 'float', value: 2 });
    expect(await mounted()).toContain('MASS');
  }, MOUNTS);

  it("loads only the packages a library declares in its bricks, refusing another by name before mounting it", async () => {
    const scalar = output(await libraryBrick('rlib.ginv'));
    expect(scalar.case === 'scalar' && scalar.value.union).toEqual({ case: 'float', value: 2 });
    const refused = await libraryBrick('rlib.mixed');
    expect(refused.union.case === 'error' && refused.union.value.message).toContain("there is no package called 'nlme' for rlib's bricks: add nlme to Imports in its DESCRIPTION");
    expect(await mounted()).not.toContain('nlme');
  }, MOUNTS);

  // Each on a package no test before it mounted: nlme, which the library brick above was refused, zoo and Rcpp
  it('mounts a package a brick reads data from with data(package = ), without a library() call', async () => {
    expect(await mounted()).not.toContain('nlme');
    const rows = output(await compute("#' @return numeric\nhandle <- function() {\n  data(Orthodont, package = \"nlme\")\n  nrow(Orthodont)\n}"));
    expect(rows.case === 'scalar' && rows.value.union).toEqual({ case: 'float', value: 108 });
    expect(await mounted()).toContain('nlme');
  }, MOUNTS);

  it('mounts a package a brick loads with loadNamespace(), or finds with system.file(package = )', async () => {
    expect(await mounted()).not.toContain('zoo');
    const loaded = output(await compute("#' @return character\nhandle <- function() environmentName(loadNamespace(\"zoo\"))"));
    expect(loaded.case === 'scalar' && loaded.value.union).toEqual({ case: 'string', value: 'zoo' });
    expect(await mounted()).toContain('zoo');
    expect(await mounted()).not.toContain('Rcpp');
    const found = output(await compute("#' @return logical\nhandle <- function() file.exists(system.file(\"DESCRIPTION\", package = \"Rcpp\"))"));
    expect(found.case === 'scalar' && found.value.union).toEqual({ case: 'bool', value: true });
    expect(await mounted()).toContain('Rcpp');
  }, MOUNTS);

  it("refuses a library brick's data(package = ) of a package its library didn't declare, as its library()", async () => {
    const refused = await libraryBrick('rlib.lung');
    expect(refused.union.case === 'error' && refused.union.value.message).toContain("there is no package called 'survival' for rlib's bricks: add survival to Imports in its DESCRIPTION");
  });

  it("mounts the bridge's bit64 when a brick gets an int64 outside R's integers, and nanotime for a time with nanoseconds", async () => {
    const big = output(await compute("#' @param x1 integer\n#' @return character\nhandle <- function(x1) paste(class(x1), as.character(x1))",
      [{ scalar: { int: '9223372036854775807' } }]));
    expect(big.case === 'scalar' && big.value.union).toEqual({ case: 'string', value: 'integer64 9223372036854775807' });
    expect(await mounted()).toEqual(expect.arrayContaining(['bit', 'bit64']));
    const time = output(await compute("#' @param x1 POSIXct\n#' @return POSIXct\nhandle <- function(x1) x1 + 1L",
      [{ scalar: { timestamp: '2024-01-02T03:04:05.123456789Z' } }]));
    expect(time.case === 'scalar' && time.value.union.case === 'timestamp' && time.value.union.value)
      .toMatchObject({ seconds: 1704164645n, nanos: 123456790 });
    expect(await mounted()).toEqual(expect.arrayContaining(['Rcpp', 'RcppCCTZ', 'nanotime', 'zoo']));
  }, MOUNTS);

  it("lists R's packages as the R that runs has them, once every one in the assets is mounted", async () => {
    await webR.evalRString('{ for (name in .mq_packages$names) .mq_packages$ensure(name); "" }');
    expect(await mounted()).toEqual(R_ASSET_PACKAGES.map(({ name }) => name).sort());
    const installed = await webR.evalRString('paste(installed.packages()[, "Package"], installed.packages()[, "Version"], sep = "=", collapse = ",")');
    expect(installed.split(',').map((pair) => pair.split('=')).map(([name, version]) => ({ name, version }))).toEqual(R_PACKAGES);
    expect(await webR.evalRString('paste(R.version$major, R.version$minor, sep = ".")')).toBe(R_VERSION);
  }, MOUNTS);

  it("computes a temporary brick's data.frame, with its logs", async () => {
    const response = await compute(`#' @return data.frame(character, numeric)
handle <- function() {
  print("fitting")
  fit <- lm(y ~ x, data.frame(x = c(1, 2, 3, 4), y = c(3, 5, 7, 9)))
  data.frame(term = names(coef(fit)), estimate = unname(coef(fit)))
}`);
    expect(output(response).case).toBe('dataframe');
    expect(response.logs.map(({ message }) => message)).toContain('[1] "fitting"');
  });

  it("describes a brick from its tags, and checks its syntax, failing INTERNAL where it doesn't parse", async () => {
    const code = "#' @param n integer How many\n#' @return numeric\nhandle <- function(n = 2L) n * 1.5\n";
    const request = toBinary(ExtractTmpFnMetadataRequestSchema, create(ExtractTmpFnMetadataRequestSchema, { code }));
    const metadata = fromBinary(FunctionMetadataSchema, (await call(WORKER_EXTRACT_TMP_FN_METADATA, request)) as Uint8Array);
    expect(metadata.inputs.map(({ name }) => name)).toEqual(['n']);
    expect(await call(WORKER_VALIDATE_SYNTAX, request)).toEqual(new Uint8Array(0));

    const broken = toBinary(ExtractTmpFnMetadataRequestSchema, create(ExtractTmpFnMetadataRequestSchema, { code: 'handle <- function( {' }));
    const err = await failure(call(WORKER_VALIDATE_SYNTAX, broken));
    expect(err).toBeInstanceOf(RpcError);
    expect(err).toMatchObject({ code: Code.INTERNAL, message: expect.stringMatching(/^SyntaxError at line 1, column \d+/) });
  });

  it('gives bricks their data files at data/<path>, and removes the ones it names, with the folders they leave empty', async () => {
    const csv = new TextEncoder().encode('x,y\n1,2\n3,4\n');
    await call(PUT_DATA_FILES, { files: [{ path: 'sales/2026/orders.csv', data: csv }] });
    const sum = output(await compute('#\' @return numeric\nhandle <- function() sum(read.csv("data/sales/2026/orders.csv")$y)'));
    expect(sum.case === 'scalar' && sum.value.union).toEqual({ case: 'float', value: 6 });

    await call(PUT_DATA_FILES, { files: [], remove: ['sales/2026/orders.csv', 'not/there.csv'] });
    expect(await webR.evalRString('paste(dir.exists("data/sales"), dir.exists("data"))')).toBe('FALSE TRUE');

    const err = await failure(call(PUT_DATA_FILES, { files: [{ path: '../escape.csv', data: csv }] }));
    expect(err).toMatchObject({ code: Code.INVALID_ARGUMENT });
  });

  it('stops a looping brick when the buffer says SIGINT, and runs the next brick', async () => {
    const running = failure(compute('handle <- function() { repeat {} }'));
    await new Promise((resolve) => setTimeout(resolve, 500));
    Atomics.store(interrupt, 0, SIGINT);
    const err = await running;
    expect(err).toMatchObject({ code: Code.INTERNAL });
    expect(Atomics.load(interrupt, 0)).toBe(0);
    expect(output(await compute('handle <- function() 1L')).case).toBe('scalar');
  });

  it('stops a brick in long C calls that SIGINT is written to again and again, as the pool does, and runs the next brick', async () => {
    // Each solve() takes R about 200 ms, in which it doesn't take interrupts
    const running = failure(compute('handle <- function() { for (i in 1:100) m <- solve(matrix(runif(250000), 500)); 1 }'));
    let ended = false;
    void running.finally(() => (ended = true));
    await new Promise((resolve) => setTimeout(resolve, 300));
    while (!ended) {
      Atomics.store(interrupt, 0, SIGINT);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(await running).toMatchObject({ code: Code.INTERNAL, message: 'the call was interrupted' });
    Atomics.store(interrupt, 0, 0);
    expect(output(await compute('handle <- function() 1L')).case).toBe('scalar');
  }, 30_000);

  it('fails a brick that calls quit() or q() with its error, at its line, and runs the next brick in the same worker', async () => {
    for (const quit of ['quit(save = "no")', 'q()']) {
      const response = await compute(`#' @return numeric\nhandle <- function() {\n  ${quit}\n  1\n}`);
      expect(response.union.case).toBe('error');
      const error = response.union.case === 'error' ? response.union.value : undefined;
      expect(error?.message).toBe(`Error: ${quitMessage(quit.slice(0, quit.indexOf('(')))} (line 3 in test.brick)`);
      expect(error?.details).toMatchObject({ error_on_line: '3' });
      expect(output(await compute("#' @return numeric\nhandle <- function() 1")).case).toBe('scalar');
    }
  });

  it("fails a brick that loads a package the environment doesn't hold, saying so in the brick's own call", async () => {
    const message = async (body: string) => {
      const response = await compute(`handle <- function() {\n  ${body}\n}`);
      return response.union.case === 'error' ? response.union.value.message : `answered ${response.union.case}`;
    };
    const absent = "there is no package called 'dplyr': it isn't in dagboard.ai's environment (line 2 in test.brick)";
    expect(await message('library(dplyr)')).toBe(`Error in library(dplyr): ${absent}`);
    expect(await message('library("dplyr", character.only = TRUE)')).toBe(`Error in library("dplyr", character.only = TRUE): ${absent}`);
    expect(await message('dplyr::filter')).toBe(`Error in dplyr::filter: ${absent}`);
    expect(await message('inherits(tryCatch(library(dplyr), error = identity), "packageNotFoundError")')).toBe('answered outputs');
    const required = await compute('handle <- function() require(dplyr)');
    const scalar = output(required);
    expect(scalar.case === 'scalar' && scalar.value.union).toEqual({ case: 'bool', value: false });
    expect(required.logs.map(({ message }) => message)).toContain("Warning in require(dplyr): there is no package called 'dplyr': it isn't in dagboard.ai's environment");
  });

  it('refuses to install a package, naming the packages bricks can load', async () => {
    for (const install of ['install.packages("glue")', 'utils::install.packages("glue")', 'webr::install("glue")']) {
      const response = await compute(`handle <- function() {\n  ${install}\n}`);
      const error = response.union.case === 'error' ? response.union.value.message : '';
      expect(error, install).toMatch(new RegExp(`^Error in ${install.replace(/[.()]/g, '\\$&')}: R bricks can't install packages: they load the packages of dagboard.ai's environment, R's base packages and .*MASS.*survival`));
    }
    expect(await webR.evalRString('as.character(nzchar(system.file(package = "glue")))')).toBe('FALSE');
  });

  it('runs bricks in UTC, whatever the zone of the process', async () => {
    expect(process.env.TZ).toBe('America/New_York');
    const scalar = output(await compute('handle <- function() format(as.POSIXct(0, origin = "1970-01-01"), "%H:%M %Z")'));
    expect(scalar.case === 'scalar' && scalar.value.union).toEqual({ case: 'string', value: '00:00 UTC' });
  });
});

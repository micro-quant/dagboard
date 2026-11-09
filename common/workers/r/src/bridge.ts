// The R bridge's host side: it runs R/'s code in a webR session, and answers faasd-worker's
// methods for a temporary brick with the shared messages of faasd.proto, as bridge-core's runner
// and syntax modules do for Python (common/workers/py). R writes its answers as protojson, and
// reads a brick's inputs from wire.ts's columns.

import { fromJson, type JsonValue } from '@bufbuild/protobuf';
import {
  type ComputeTmpFnRequest,
  type ExtractTmpFnMetadataRequest,
  type FunctionMetadata,
  FunctionMetadataSchema,
  type FunctionResponse,
  FunctionResponseSchema,
} from '@microquant/contracts/shared/faasd';
import type { RLibrary } from './library.ts';
import { type RData, rList, toR } from './wire.ts';

/** R/'s files, in the order they load. */
export const R_FILES = [
  'json.R', 'types.R', 'decode.R',
  'encode.R', 'encode-array.R', 'encode-index.R', 'encode-series.R', 'encode-dataframe.R', 'encode-multimap.R',
  'run.R', 'brick.R', 'describe.R', 'syntax.R', 'log.R', 'environment.R', 'compute.R', 'library.R',
] as const;

/** What the bridge needs of a webR session, which webR's `WebR` gives. */
export interface RSession {
  /** Evaluates R code, with `env`'s values bound, to the character(1) it returns. */
  evalRString(code: string, options?: { env?: Record<string, RData | string | boolean> }): Promise<string>;
}

/**
 * A brick's code with its lines ended by \n alone. An editor may send \r\n, as Monaco keeps the
 * line ends of the code it was given, and R's parser reads a \r as a token of its own,
 * where Python's reads it as a line end.
 */
const lf = (code: string): string => code.replace(/\r\n?/g, '\n');

/** A temporary brick's code failed to load: what a Python brick's import raising gives (runner.BrickImportError). */
export class BrickImportError extends Error {
  override name = 'BrickImportError';
}

/** The code doesn't parse: "SyntaxError at line <l>, column <c>: <msg>", as bridge_core.syntax says it. */
export class InvalidSyntax extends Error {
  override name = 'InvalidSyntax';
}

/** The bridge itself failed, as for inputs or a result it can't convert, which faasd-worker answers as INTERNAL. */
export class BridgeError extends Error {
  override name = 'BridgeError';
}

/**
 * The call stopped because webR interrupted it, as the host does to abort a brick. R catches the
 * interrupt in the bridge, so that the session goes on to run the next call: a non-interactive R
 * would quit at an interrupt that nothing catches.
 */
export class Interrupted extends Error {
  override name = 'Interrupted';
}

type Answer = { ok: JsonValue } | { failure: { kind: 'import' | 'internal' | 'interrupted'; message: string } };

const FAILURES = { import: BrickImportError, internal: BridgeError, interrupted: Interrupted };

// The environment R/'s functions live in, in R's global one
const BRIDGE = '.mq_bridge';

export class RBridge {
  private readonly session: RSession;

  private constructor(session: RSession) {
    this.session = session;
  }

  /**
   * Loads R/'s code, the files in R_FILES joined in order, into the session. A host reads them
   * as it bundles its files; in Node, `readBridgeSource()` reads them.
   */
  static async start(session: RSession, source: string): Promise<RBridge> {
    await session.evalRString(
      `{ env <- new.env(parent = globalenv()); eval(parse(text = source, keep.source = FALSE), env); assign("${BRIDGE}", env, envir = globalenv()); "" }`,
      { env: { source } },
    );
    return new RBridge(session);
  }

  /** ExtractTmpFnMetadata: the brick's inputs, outputs, doc, kind and secrets, from its tags. */
  async extractTmpFnMetadata(request: ExtractTmpFnMetadataRequest): Promise<FunctionMetadata> {
    const answer = await this.call('describe(code)', { code: lf(request.code) });
    return fromJson(FunctionMetadataSchema, answer);
  }

  /** ValidateSyntax: resolves when the code parses, and rejects with InvalidSyntax where it doesn't. */
  async validateSyntax(request: ExtractTmpFnMetadataRequest): Promise<void> {
    const text = await this.call('syntax(code)', { code: lf(request.code) });
    if (text !== '') {
      throw new InvalidSyntax(String(text));
    }
  }

  /**
   * ComputeTmpFn: runs the brick on its inputs. The brick's own error comes back in the response,
   * and a call that webR interrupts rejects with Interrupted.
   */
  async computeTmpFn(request: ComputeTmpFnRequest): Promise<FunctionResponse> {
    const inputs = rList(Object.fromEntries((request.inputs?.items ?? []).map((item) => [item.name, toR(item.value)])));
    const envVars = request.envVars;
    const answer = await this.call('compute(code, name, inputs, env_names, env_values, env_secure, with_stdouterr)', {
      code: lf(request.code),
      name: request.functionName,
      inputs,
      env_names: { type: 'character', names: null, values: envVars.map((v) => v.name) },
      env_values: { type: 'character', names: null, values: envVars.map((v) => v.value) },
      env_secure: { type: 'logical', names: null, values: envVars.map((v) => v.secure) },
      with_stdouterr: request.withStdouterr,
    });
    return fromJson(FunctionResponseSchema, answer);
  }

  /**
   * Attaches an R library's package code (library.ts): its R/ files, run in order in an environment
   * on R's search path, package:<name>, which its bricks' code then finds its functions in.
   * Attaching it again replaces it. Rejects with BrickImportError where a file fails.
   */
  async attachLibrary({ name, sources }: Pick<RLibrary, 'name' | 'sources'>): Promise<void> {
    await this.call('attach_library(name, paths, sources)', {
      name,
      paths: { type: 'character', names: null, values: sources.map(({ path }) => path) },
      sources: { type: 'character', names: null, values: sources.map(({ text }) => lf(text)) },
    });
  }

  private async call(call: string, env: Record<string, RData | string | boolean>): Promise<JsonValue> {
    const text = await this.session.evalRString(`${BRIDGE}$interruptible(${BRIDGE}$${call})`, { env });
    const answer = JSON.parse(text) as Answer;
    if ('failure' in answer) {
      throw new FAILURES[answer.failure.kind](answer.failure.message);
    }
    return answer.ok;
  }
}


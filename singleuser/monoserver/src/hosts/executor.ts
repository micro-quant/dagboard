// The executor over the runtime hosts: the engine's FunctionExecutor and the
// registry's MetadataExtractor. It reads a brick from the registry and sends it to the host of the
// brick's runtime: a library brick by its package and module path, a temporary one with its code,
// as the multi-user edition's function service, faasd-central, sends them to its workers, with
// the workspace's data files that the brick's code or its string inputs name. An untrusted
// source's brick runs in that source's own hosts. The router's Compute, ComputeCode and
// ValidateSyntax run on it too.

import { create } from '@bufbuild/protobuf';
import { timestampNow } from '@bufbuild/protobuf/wkt';
import { Code, RpcError } from '@microquant/contracts/rpc';
import {
  ComputeRequestSchema, ComputeTmpFnRequestSchema, ComputeWorkerRequestSchema, LogEntry_LogType, LogEntrySchema, type ComputeCodeRequest, type ComputeRequest,
  type ExtractTmpFnMetadataRequest, type FunctionMetadata, type FunctionResponse,
} from '@microquant/contracts/shared/faasd';
import { RuntimeEnvironmentIdSchema, type EnvironmentVariable, type RuntimeEnvironmentId } from '@microquant/contracts/shared/runtime';
import type { ValueMap } from '@microquant/contracts/shared/wire_types';
import { hex } from '../bytes.ts';
import { DEFAULT_TIMEOUT_MILLISECONDS, type FunctionExecutor } from '../engine/index.ts';
import { messageOf } from '../errors.ts';
import { dataPathOf, dataPathsIn, namedDataFiles } from '../registry/data-files.ts';
import { brickId, checkImports, LIBRARY, type DataFiles, type FunctionRegistry, type MetadataExtractor } from '../registry/index.ts';
import { runtimeName, type BrickFile, type RuntimeHost, type RuntimeHosts } from './host.ts';

export interface BrickExecutorOptions {
  /** The hosts, by the runtime each runs. */
  hosts: RuntimeHosts;
  /** Where the bricks are, and the sources the user added keep theirs, with their data files. */
  registry: Pick<FunctionRegistry, 'brick' | 'libraryRuntime'> & Partial<Pick<FunctionRegistry, 'sourceBrick' | 'storedId' | 'namesShort'>>;
  /**
   * The environment variables the user's own bricks get, or how to read them as each brick runs,
   * such as the variables the user keeps in this browser. Plain values only: a secure one is
   * refused, since a secure value never goes to a brick's worker. An untrusted source's bricks,
   * which run in that source's own hosts, get none. Default: none.
   */
  env?: readonly EnvironmentVariable[] | (() => Promise<readonly EnvironmentVariable[]>);
  /**
   * The workspace's data files, which a brick reads at `data/<path>` when its code or one of its
   * string inputs names them (data-files.ts). A brick of another source reads that source's.
   * Default: none.
   */
  data?: DataFiles;
  /**
   * How long a temporary brick's metadata may take to read, which imports its code, so its top
   * level runs: once it's passed, the host stops the import, as it does a brick's run after its
   * timeout. Default: DEFAULT_TIMEOUT_MILLISECONDS, a brick's.
   */
  metadataMilliseconds?: number;
}

export class BrickExecutor implements FunctionExecutor, MetadataExtractor {
  private readonly hosts: RuntimeHosts;
  private readonly registry: BrickExecutorOptions['registry'];
  private readonly env: () => Promise<EnvironmentVariable[]>;
  private readonly data: BrickExecutorOptions['data'];
  private readonly metadataMilliseconds: number;

  constructor({ hosts, registry, env = [], data, metadataMilliseconds = DEFAULT_TIMEOUT_MILLISECONDS }: BrickExecutorOptions) {
    if (typeof env !== 'function') {
      plain(env);
    }
    this.hosts = hosts;
    this.registry = registry;
    this.env = typeof env === 'function' ? async () => plain(await env()) : async () => [...env];
    this.data = data;
    this.metadataMilliseconds = metadataMilliseconds;
  }

  /** The most bricks the hosts run at once, together, and at least 1. */
  get workerLimit(): number {
    let limit = 0;
    for (const host of this.hosts.values()) {
      limit += host.workerLimit;
    }
    return Math.max(limit, 1);
  }

  /** The brick's metadata from the registry. A brick that isn't there throws. */
  async metadata(functionId: string): Promise<FunctionMetadata | undefined> {
    return (await this.registry.brick(functionId)).info.metadata;
  }

  /**
   * Starts fetching ahead what the bricks of `functionIds` import, as their libraries declare it:
   * a library brick's library's, in its runtime's host, and an untrusted source's brick's
   * in that source's own hosts. The workspace's own bricks load what they import as they run.
   */
  prefetch(functionIds: readonly string[]): void {
    // Each library's once in each host
    const started = new Map<RuntimeHost, Set<string | undefined>>();
    for (const functionId of functionIds) {
      void this.registry.brick(functionId).then((brick) => {
        if (brick.kind === 'temporary' && brick.hosts === undefined) {
          return;
        }
        const host = this.host(brick.info.metadata?.runtimeEnvId, functionId, brick.kind === 'temporary' ? brick.hosts : undefined);
        const library = brick.kind === 'library' ? brick.package : undefined;
        const libraries = started.get(host) ?? new Set();
        if (!libraries.has(library)) {
          started.set(host, libraries.add(library));
          host.prefetch?.(library);
        }
      }).catch(() => {});
    }
  }

  /** Runs a brick for the engine, with its logs, as dagger asks for them, saying with `waiting` while it waits for a worker. */
  compute(functionId: string, inputs: ValueMap | undefined, signal: AbortSignal, waiting?: (waits: boolean) => void): Promise<FunctionResponse> {
    return this.run(create(ComputeRequestSchema, { functionId, inputs, withStdouterr: true }), signal, waiting);
  }

  /**
   * Runs a brick on a request, and answers with the id asked, as faasd-central's Compute does. A
   * brick that isn't there is NOT_FOUND, and one whose runtime has no host INVALID_ARGUMENT. A
   * library brick's failure in its host is INTERNAL, and a temporary one's keeps its code. Its host
   * gets the data files it names, and no others. A git library's brick that imports another brick
   * library is FAILED_PRECONDITION (imports.ts). Its host says with `waiting` while the brick waits for a worker.
   */
  async run(request: ComputeRequest, signal: AbortSignal, waiting?: (waits: boolean) => void): Promise<FunctionResponse> {
    const { functionId, inputs, withStdouterr } = request;
    const brick = await this.registry.brick(functionId);
    const host = this.host(brick.info.metadata?.runtimeEnvId, functionId, brick.kind === 'temporary' ? brick.hosts : undefined);
    const files = await this.files(brick.info.code, inputs, brick.kind === 'temporary' ? brick.data : undefined);
    const envVars = await this.envFor(brick.kind === 'temporary' ? brick.hosts : undefined);
    let response: FunctionResponse;
    if (brick.kind === 'library') {
      const workerRequest = create(ComputeWorkerRequestSchema, {
        request: { functionId: `${brick.package}.${brick.path}`, inputs, withStdouterr }, envVars, withStdouterr,
      });
      try {
        response = await host.compute(workerRequest, signal, files, waiting);
      } catch (err) {
        throw signal.aborted ? err : new RpcError(Code.INTERNAL, `could not compute function: ${messageOf(err)}`);
      }
    } else {
      if (brick.imports !== undefined) {
        checkImports(functionId, brick.info.code, brick.imports);
      }
      response = await host.computeTmpFn(create(ComputeTmpFnRequestSchema, {
        codeHash: brick.info.metadata?.codeHash, code: brick.info.code, functionName: functionId.slice(functionId.lastIndexOf('/') + 1),
        inputs, envVars, withStdouterr,
      }), signal, files, waiting);
    }
    response.functionId = functionId;
    if (brick.kind !== 'temporary' || brick.hosts === undefined) {
      missingSecrets(response, brick.info.metadata?.secrets ?? [], envVars);
    }
    return response;
  }

  /**
   * Runs code that isn't saved on a request's inputs, in the host of the runtime it names, as run()
   * runs a temporary brick, with the data files the code or its string inputs name, and answers
   * with the request's function id, which names the brick the code is an edit of, if any.
   * Nothing is stored. A runtime with no host, or an id that isn't a brick's, is INVALID_ARGUMENT.
   * A library brick's edit runs in its library's runtime, where its package's other modules are,
   * so it imports them as the saved brick does, and an untrusted source's brick's edit in that
   * source's own hosts, as the brick does, with the imports a git library's brick may have.
   */
  async runCode(request: ComputeCodeRequest, signal: AbortSignal): Promise<FunctionResponse> {
    const { runtimeEnvId, functionId, code, inputs, withStdouterr } = request;
    if (runtimeEnvId === undefined) {
      throw new RpcError(Code.INVALID_ARGUMENT, 'computing code needs its runtime_env_id');
    }
    // The host's logs name the brick the code is an edit of, and a new one "untitled"
    let functionName = 'untitled';
    const source = functionId === '' ? undefined : await this.registry.sourceBrick?.(functionId);
    if (source !== undefined) {
      functionName = source.name;
    } else if (functionId !== '') {
      const id = brickId(this.registry.storedId?.(functionId) ?? functionId);
      functionName = id.kind === 'library' ? id.path : id.name;
    }
    const host = this.host(runtimeEnvId, undefined, source?.hosts);
    if (source?.imports !== undefined) {
      checkImports(functionId, code, source.imports);
    }
    const files = await this.files(code, inputs, source?.store);
    const envVars = await this.envFor(source?.hosts);
    const response = await host.computeTmpFn(create(ComputeTmpFnRequestSchema, {
      code, functionName, inputs, envVars, withStdouterr,
    }), signal, files);
    response.functionId = functionId;
    return response;
  }

  /**
   * Reads a temporary brick's metadata in its runtime's host, as SaveTmpFunction and DescribeCode
   * do, which no client cancels. Reading it runs the code's top level, so code there that never
   * returns would hold its worker for good: after metadataMilliseconds in a worker, not counting
   * the wait for one, the read fails DEADLINE_EXCEEDED, and the host stops it.
   */
  async extractMetadata(runtime: RuntimeEnvironmentId, request: ExtractTmpFnMetadataRequest): Promise<FunctionMetadata> {
    const host = this.host(runtime);
    const controller = new AbortController();
    const seconds = Math.round(this.metadataMilliseconds / 1000);
    const reason = new RpcError(
      Code.DEADLINE_EXCEEDED,
      `the brick's code didn't finish loading within ${seconds} s, so its inputs and outputs can't be read: code outside its functions runs each time they're read`,
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ended = false;
    const arm = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(reason), this.metadataMilliseconds);
    };
    const waiting = (waits: boolean): void => {
      if (waits) {
        clearTimeout(timer);
      } else if (!ended) {
        arm();
      }
    };
    arm();
    try {
      return await host.extractTmpFnMetadata(request, controller.signal, waiting);
    } finally {
      ended = true;
      clearTimeout(timer);
    }
  }

  /**
   * Checks a brick's code, as faasd-central's ValidateSyntax does, in the runtime its id names:
   * `<org>.<bucket>/<name>/<path>`, where `<org>.<bucket>/<name>` is a runtime, such as
   * `_root.lib/pyodide`, or a library, whose runtime checks it, such as `_root.lib/examples`. A
   * default source's library, whose bricks the app names `<library>/<module.path>`, is named
   * `<library>/<path>` too, such as `examples/`. A temporary brick's id names no runtime, so it's
   * INVALID_ARGUMENT, and one that names neither NOT_FOUND.
   */
  async validateSyntax(request: ExtractTmpFnMetadataRequest, signal: AbortSignal): Promise<void> {
    const id = brickId(this.syntaxId(request.functionId));
    if (id.kind !== 'library') {
      throw new RpcError(Code.INVALID_ARGUMENT, 'validation requires a pseudo-name that references a specific repository');
    }
    const named = create(RuntimeEnvironmentIdSchema, { org: id.org, bucket: id.bucket, name: id.environment });
    let runtime: RuntimeEnvironmentId | undefined = named;
    if (!this.hosts.has(runtimeName(named))) {
      runtime = `${id.org}.${id.bucket}` === LIBRARY ? this.registry.libraryRuntime(id.environment) : undefined;
    }
    if (runtime === undefined) {
      throw new RpcError(Code.NOT_FOUND, `${runtimeName(named)} is neither a runtime with a host nor a library`);
    }
    await this.host(runtime).validateSyntax(request, signal);
  }

  // ValidateSyntax's id, with a default source's library, `<library>/<path>`, as its stored form
  // names it, `_root.lib/<library>/<path>`, so the library's runtime checks it
  private syntaxId(functionId: string): string {
    const parts = functionId.split('/');
    return parts.length === 2 && this.registry.namesShort?.(parts[0]) === true ? `${LIBRARY}/${functionId}` : functionId;
  }

  // The env vars of a brick that runs in `hosts`: none for an untrusted source's, which runs in its
  // own hosts, and the user's for the rest
  private async envFor(hosts: RuntimeHosts | undefined): Promise<EnvironmentVariable[]> {
    return hosts === undefined ? this.env() : [];
  }

  // The data files that a brick's code or its string inputs name: its source's, or the workspace's
  private async files(code: string, inputs: ValueMap | undefined, data = this.data): Promise<BrickFile[]> {
    const named = new Set(dataPathsIn(code));
    for (const { value } of inputs?.items ?? []) {
      const scalar = value?.union.case === 'scalar' ? value.union.value.union : undefined;
      const path = scalar?.case === 'string' ? dataPathOf(scalar.value) : undefined;
      if (path !== undefined) {
        named.add(path);
      }
    }
    if (data === undefined || named.size === 0) {
      return [];
    }
    const files: BrickFile[] = [];
    for (const path of namedDataFiles(named, await data.dataPaths())) {
      const bytes = await data.dataFile(path);
      if (bytes !== undefined) {
        files.push({ path, bytes, digest: await sha256(bytes) });
      }
    }
    return files;
  }

  // The host of a runtime, among the app's hosts or those given: a runtime with none is
  // INVALID_ARGUMENT, as faasd-central answers one with no worker
  private host(runtime: RuntimeEnvironmentId | undefined, functionId?: string, hosts = this.hosts): RuntimeHost {
    const name = runtime === undefined ? undefined : runtimeName(runtime);
    const host = name === undefined ? undefined : hosts.get(name);
    if (host === undefined) {
      const of = functionId === undefined ? '' : `, the runtime of ${functionId}`;
      throw new RpcError(Code.INVALID_ARGUMENT, name === undefined ? `${functionId} has no runtime` : `no runtime host runs ${name}${of}`);
    }
    return host;
  }
}

// The variables, which must all be plain: a secure value never goes to a brick's worker
function plain(env: readonly EnvironmentVariable[]): EnvironmentVariable[] {
  const secure = env.find((variable) => variable.secure);
  if (secure !== undefined) {
    throw new Error(`the environment variable ${secure.name} is secure, and bricks get plain values only`);
  }
  return [...env];
}

// The bytes' SHA-256, in hex
async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  return hex(digest);
}

/**
 * Says first in a response's logs which of the secrets a brick declares, in its module's
 * brick_secrets, the user has neither as a secret nor as a variable, so the brick's failure to
 * read one says where to add it.
 */
function missingSecrets(response: FunctionResponse, declared: readonly string[], env: readonly EnvironmentVariable[]): void {
  const missing = declared.filter((name) => !env.some((variable) => variable.name === name));
  if (missing.length > 0) {
    response.logs.unshift(create(LogEntrySchema, {
      timestamp: timestampNow(),
      type: LogEntry_LogType.STDERR,
      message: `This brick reads ${missing.length === 1 ? 'the secret' : 'the secrets'} ${missing.join(', ')}, which this browser doesn't have: add ${missing.length === 1 ? 'it' : 'them'} in Settings, Environments, Secrets.\n`,
    }));
  }
}

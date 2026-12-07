// The CodeImport method, for the port router: singleuser.CodeImport/Convert, a server
// stream over the postMessage RPC (@microquant/contracts/code-import). Each call reads the user's
// key from its metadata, as the assistant's keyed calls do, and makes an engine for the call and a
// draft of the workspace. A call that names a GitHub repo reads its project first (repo.ts).
// It streams the conversion's events, and drops the draft when the conversion ends, fails or is
// cancelled. The key goes to the engine and nowhere else.

import { AI_LANGUAGE_METADATA, AI_PROVIDERS, aiModelPrice, spendLimitOf, type AiPrice } from '@microquant/contracts/assistant';
import {
  CODE_EXTENSIONS, CONVERT_CODE, MAX_DATA_FILES, MAX_FILE_BYTES, TABLE_EXTENSIONS, WORKBOOK_EXTENSIONS, type ConvertCodeEvent, type ImportFile,
} from '@microquant/contracts/code-import';
import { Code, RpcError, type CallContext } from '@microquant/contracts/rpc';
import type { GitHostsOptions } from '../bundles/git-hosts.ts';
import type { EngineCredentials, EngineFactory } from '../assistant/engine.ts';
import { Meter } from '../assistant/meter.ts';
import type { OperationGateway } from '../assistant/operations.ts';
import { credentialsOf, vendorEngines } from '../assistant/service.ts';
import { convert, type CodeAnalyser, type ConversionDataFile, type ConversionOptions } from './conversion.ts';
import { readRepoProject } from './repo.ts';

// Names the conversion in the spend limit's message
const WHO = 'The conversion';
// The model that writes and checks a conversion's bricks with an Anthropic key whose own model costs
// more: the specialists make most of a conversion's calls, and the user's model still plans the
// conversion and builds and checks the dagboard
const WRITER_MODEL = 'claude-sonnet-5-5';

// The writer's credentials, for a key of Anthropic's whose model is listed with dearer output than
// the writer's; none for any other, whose every agent calls the user's model
function writerOf(credentials: EngineCredentials): { credentials: EngineCredentials; price: AiPrice } | undefined {
  if ('managed' in credentials || credentials.vendor !== 'anthropic') {
    return undefined;
  }
  const { models } = AI_PROVIDERS.anthropic;
  const own = models.find(({ id }) => id === credentials.model)?.price;
  const price = models.find(({ id }) => id === WRITER_MODEL)?.price;
  return own === undefined || price === undefined || own.output <= price.output ? undefined : { credentials: { ...credentials, model: WRITER_MODEL }, price };
}

/** A draft of the workspace, as the router's createDraft makes it. */
export interface ConversionDraft {
  /** The draft's router: the operations run there. */
  readonly router: OperationGateway;
  /** A dagboard of the draft as a bundle, with the temporary bricks it uses. */
  export(dagboardId: string): Promise<Uint8Array>;
  /** Puts data files in the draft, such as a workbook's tables. */
  writeData(files: ConversionDataFile[]): Promise<void>;
  close(): void;
}

export interface CodeImportServiceOptions {
  /** Makes a draft of the workspace, one per conversion. */
  draft: () => ConversionDraft;
  /** Makes each conversion's engine. Default: vendorEngines() on the global fetch. */
  engines?: EngineFactory;
  /** Reads the files: the pool of Pyodide hosts. Default: none, so the model can't read them. */
  analyser?: CodeAnalyser;
  /** How many times the model may answer in one conversion, the specialists included. Default: 100. */
  maxTurns?: number;
  /** How a repo to convert is read. Default: from GitHub itself, with the global fetch. */
  gitHosts?: GitHostsOptions;
}

type StreamRoute = (body: unknown, context: CallContext) => AsyncIterable<unknown>;

export class CodeImportService {
  private readonly draft: () => ConversionDraft;
  private readonly engines: EngineFactory;
  private readonly analyser?: CodeAnalyser;
  private readonly maxTurns: number;
  private readonly gitHosts?: GitHostsOptions;

  constructor({ draft, engines = vendorEngines(), analyser, maxTurns = 100, gitHosts }: CodeImportServiceOptions) {
    this.draft = draft;
    this.engines = engines;
    this.analyser = analyser;
    this.maxTurns = maxTurns;
    this.gitHosts = gitHosts;
  }

  /** The streamed methods served, from a request and the call's context to its events. */
  methods(): Record<string, StreamRoute> {
    return { [CONVERT_CODE]: (body, context) => this.convert(body, context) };
  }

  /**
   * ConvertCodeRequest → its events, an operation's each, then the result. A request that isn't
   * one is INVALID_ARGUMENT, and a call without a key FAILED_PRECONDITION, before any draft, as is
   * a repo that can't be read (readRepoProject).
   */
  async *convert(body: unknown, { metadata, signal }: CallContext): AsyncGenerator<ConvertCodeEvent> {
    const asked = requestOf(body);
    const credentials = credentialsOf(metadata);
    const engine = this.engines(credentials);
    // With the user's own key, the conversion's calls are priced at the model's list prices and
    // stop at the user's spend limit; a subscriber's managed AI counts its own credits
    const meter = 'managed' in credentials
      ? new Meter({ who: WHO })
      : new Meter({ price: aiModelPrice(credentials.vendor, credentials.model), limit: spendLimitOf(metadata), who: WHO });
    const writes = writerOf(credentials);
    const writer = writes === undefined ? undefined : { engine: this.engines(writes.credentials), meter: meter.priced(writes.price) };
    const request = asked.repo === undefined ? asked : await this.readRepo(asked.repo, asked, signal);
    signal.throwIfAborted();
    // Aborted when the call is cancelled, or when the caller stops reading
    const controller = new AbortController();
    const cancel = () => controller.abort(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    const draft = this.draft();
    const events = new Events();
    const done = convert({
      ...request, engine, language: metadata[AI_LANGUAGE_METADATA], draft: draft.router, exportDagboard: (id) => draft.export(id), writeData: (files) => draft.writeData(files),
      analyser: this.analyser, maxTurns: this.maxTurns, meter, ...(writer !== undefined && { writer }), onOperation: (event) => events.push(event), signal: controller.signal,
    }).then((result) => events.end(result), (err: unknown) => events.fail(err));
    try {
      yield* events;
    } finally {
      signal.removeEventListener('abort', cancel);
      controller.abort(new RpcError(Code.CANCELLED, 'The conversion was cancelled'));
      await done;
      draft.close();
    }
  }

  // The request with the repo's project as its code, named unlike its data files
  private async readRepo(url: string, { data, prompt }: { data: ImportFile[]; prompt: string }, signal: AbortSignal): Promise<Picked> {
    const { code, source, leftOut } = await readRepoProject(url, this.gitHosts, signal);
    if (data.some(({ name }) => name === code.name)) {
      throw new RpcError(Code.INVALID_ARGUMENT, `A data file is named ${code.name}, as the repo's project is`);
    }
    return { code, repo: { source, leftOut }, data, prompt };
  }
}

// What a conversion converts: its code, its repo's project among them, with the data files and the prompt
type Picked = Pick<ConversionOptions, 'code' | 'repo' | 'data' | 'prompt'>;

// The request, checked: its code, or else its repo's URL, which readRepo reads
function requestOf(body: unknown): (Omit<Picked, 'repo'> & { repo?: undefined }) | { repo: string; data: ImportFile[]; prompt: string } {
  if (body === null || typeof body !== 'object') {
    throw new RpcError(Code.INVALID_ARGUMENT, `${CONVERT_CODE} takes {code or repo, data?, prompt?}`);
  }
  const { code: codeField, repo, data: dataField = [], prompt = '' } = body as Record<string, unknown>;
  if (repo !== undefined) {
    if (codeField !== undefined) {
      throw new RpcError(Code.INVALID_ARGUMENT, 'A conversion takes a file of code or a repo, not both');
    }
    if (typeof repo !== 'string') {
      throw new RpcError(Code.INVALID_ARGUMENT, "repo must be a GitHub repo's URL");
    }
    if (!Array.isArray(dataField)) {
      throw new RpcError(Code.INVALID_ARGUMENT, 'data must be a list of files');
    }
    return { repo, ...filesOf([], dataField, prompt) };
  }
  const code = fileOf(codeField, 'code');
  const endsIn = (extensions: readonly string[]) => extensions.some((extension) => code.name.toLowerCase().endsWith(extension));
  if (!endsIn(CODE_EXTENSIONS) && !endsIn(TABLE_EXTENSIONS)) {
    throw new RpcError(
      Code.INVALID_ARGUMENT,
      `A conversion takes a notebook (.ipynb), a Python module (.py), a project's zip (.zip), an Excel workbook (.xlsx, .xlsm) or a CSV file alone (.csv), not ${code.name}`,
    );
  }
  if (!Array.isArray(dataField)) {
    throw new RpcError(Code.INVALID_ARGUMENT, 'data must be a list of files');
  }
  // A workbook holds its data, and a CSV file is its data, which the model gets only the first rows of
  if (endsIn(WORKBOOK_EXTENSIONS) && dataField.length > 0) {
    throw new RpcError(Code.INVALID_ARGUMENT, "A workbook's conversion takes no data files: its tables are its data");
  }
  if (endsIn(TABLE_EXTENSIONS) && dataField.length > 0) {
    throw new RpcError(Code.INVALID_ARGUMENT, "A CSV file's conversion takes no data files: it converts alone, as one table");
  }
  return { code, ...filesOf([code], dataField, prompt) };
}

// The data files, named unlike the code and each other, and the prompt
function filesOf(code: ImportFile[], dataField: unknown[], prompt: unknown): { data: ImportFile[]; prompt: string } {
  if (dataField.length > MAX_DATA_FILES) {
    throw new RpcError(Code.INVALID_ARGUMENT, `A conversion takes at most ${MAX_DATA_FILES} data files, not ${dataField.length}`);
  }
  const data = dataField.map((file, i) => fileOf(file, `data[${i}]`));
  const names = new Set<string>();
  for (const { name } of [...code, ...data]) {
    if (names.has(name)) {
      throw new RpcError(Code.INVALID_ARGUMENT, `Two files are named ${name}`);
    }
    names.add(name);
  }
  if (typeof prompt !== 'string') {
    throw new RpcError(Code.INVALID_ARGUMENT, 'prompt must be text');
  }
  return { data, prompt };
}

function fileOf(value: unknown, field: string): ImportFile {
  const { name, data } = (value ?? {}) as Partial<ImportFile>;
  if (typeof name !== 'string' || name === '' || !(data instanceof Uint8Array)) {
    throw new RpcError(Code.INVALID_ARGUMENT, `${field} must be a file, {name, data}, with its bytes as a Uint8Array`);
  }
  if (data.byteLength > MAX_FILE_BYTES) {
    throw new RpcError(Code.INVALID_ARGUMENT, `${name} is ${(data.byteLength / 2 ** 20).toFixed(1)} MB, over the ${MAX_FILE_BYTES / 2 ** 20} MB a file can be`);
  }
  return { name, data };
}

// The events, as the conversion gives them, for the stream to yield: the operations', then the
// result, or the conversion's error
class Events implements AsyncIterable<ConvertCodeEvent> {
  private readonly items: ConvertCodeEvent[] = [];
  private ended = false;
  private failure?: { error: unknown };
  private wake?: () => void;

  push(event: ConvertCodeEvent): void {
    this.items.push(event);
    this.wake?.();
  }

  end(last: ConvertCodeEvent): void {
    this.push(last);
    this.ended = true;
    this.wake?.();
  }

  fail(error: unknown): void {
    this.failure = { error };
    this.wake?.();
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<ConvertCodeEvent> {
    for (;;) {
      const next = this.items.shift();
      if (next !== undefined) {
        yield next;
      } else if (this.failure !== undefined) {
        throw this.failure.error;
      } else if (this.ended) {
        return;
      } else {
        await new Promise<void>((resolve) => {
          this.wake = resolve;
        });
        this.wake = undefined;
      }
    }
  }
}

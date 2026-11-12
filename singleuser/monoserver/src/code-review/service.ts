// The CodeReview methods, for the port router: singleuser.CodeReview/Scan and Review
// (@microquant/contracts/code-review). Scan gives the static findings in Python files from outside
// the workspace, from the pool of Pyodide hosts, and in outside widgets' scripts and stylesheets,
// from the widget SDK's scan, with no key and no network. Review reads the
// user's key from its metadata, as the assistant's keyed calls do, and makes an engine for the call,
// which asks the vendor for its review. The key goes to the engine and nowhere else.

import { AI_LANGUAGE_METADATA } from '@microquant/contracts/assistant';
import {
  CODE_SCAN_VERSION, isWidgetCode, MAX_REVIEW_CHARACTERS, MAX_SCAN_CHARACTERS, REVIEW_FILES, SCAN_FILES, type CodeReview, type CodeScan, type ReviewFile,
  type ReviewFilesRequest, type ReviewUpdate, type ScanFilesRequest,
} from '@microquant/contracts/code-review';
import { Code, RpcError, type CallContext } from '@microquant/contracts/rpc';
import type { ScanFiles } from '@microquant/contracts/runtime-worker';
import type { EngineFactory } from '../assistant/engine.ts';
import { credentialsOf, vendorEngines } from '../assistant/service.ts';
import { reviewFiles } from './review.ts';

/** Scans Python files without running them: the pool of Pyodide hosts. Widget files never reach it. */
export interface CodeScanner {
  /** The static findings, as JSON text valid against code-scan.json. */
  scanCode(files: ScanFiles, signal: AbortSignal): Promise<string>;
}

export interface CodeReviewServiceOptions {
  /** Scans the files: the pool of Pyodide hosts. Default: none, so Scan fails with UNAVAILABLE. */
  scanner?: CodeScanner;
  /**
   * The top-level modules of the app's Python libraries, such as `brickutils`, which a file may
   * import as it may import the runtime's packages: the default sources' packages, which no lock of
   * the runtime's holds. Default: none.
   */
  libraries?: () => readonly string[];
  /** Makes each review's engine. Default: vendorEngines() on the global fetch. */
  engines?: EngineFactory;
}

type Route = (body: unknown, context: CallContext) => Promise<unknown>;

export class CodeReviewService {
  private readonly scanner?: CodeScanner;
  private readonly engines: EngineFactory;
  private readonly libraries: () => readonly string[];

  constructor({ scanner, engines = vendorEngines(), libraries = () => [] }: CodeReviewServiceOptions = {}) {
    this.scanner = scanner;
    this.engines = engines;
    this.libraries = libraries;
  }

  /** The methods served, from a request and the call's context to its answer. */
  methods(): Record<string, Route> {
    return {
      [SCAN_FILES]: (body, context) => this.scan(body, context),
      [REVIEW_FILES]: (body, context) => this.review(body, context),
    };
  }

  /**
   * ScanFilesRequest → CodeScan: the Python files' findings from the scanner, with the app's
   * libraries' modules beside the request's, and the widget files' from the widget SDK's scan,
   * which needs no runtime, sorted by path. A request that isn't one is INVALID_ARGUMENT, and one
   * with Python files when there's no scanner UNAVAILABLE.
   */
  async scan(body: unknown, { signal }: CallContext): Promise<CodeScan> {
    const request = scanRequestOf(body);
    const { files } = request;
    const known = [...new Set([...(request.modules ?? []), ...this.libraries()])];
    const modules = request.modules === undefined && known.length === 0 ? undefined : known;
    const widgets = files.filter(({ path }) => isWidgetCode(path));
    const python = files.filter(({ path }) => !isWidgetCode(path));
    let scanned: CodeScan = { schemaVersion: CODE_SCAN_VERSION, files: [], hosts: [] };
    if (python.length > 0 || widgets.length === 0) {
      if (this.scanner === undefined) {
        throw new RpcError(Code.UNAVAILABLE, 'The app has no Python runtime to check the code in');
      }
      scanned = JSON.parse(await this.scanner.scanCode({ files: python, ...(modules !== undefined && { modules }) }, signal)) as CodeScan;
    }
    if (widgets.length === 0) {
      return scanned;
    }
    // Loaded on its first use, so the worker's first load stays within its budget
    const [{ scanWidgetFile }, { parse }] = await Promise.all([import('@microquant/widget-sdk/scan.ts'), import('acorn')]);
    const all = [...scanned.files, ...widgets.map((file) => scanWidgetFile(file, parse))].sort((a, b) => compare(a.file, b.file));
    return { schemaVersion: scanned.schemaVersion, files: all, hosts: [...new Set(all.flatMap(({ hosts }) => hosts))].sort(compare) };
  }

  /**
   * ReviewFilesRequest → CodeReview. A call without a key is FAILED_PRECONDITION, with
   * AI_KEY_MISSING, and a request that isn't one INVALID_ARGUMENT, before the vendor is asked.
   */
  async review(body: unknown, { metadata, signal }: CallContext): Promise<CodeReview> {
    const credentials = credentialsOf(metadata);
    const request = reviewRequestOf(body);
    return reviewFiles({ engine: this.engines(credentials), request, language: metadata[AI_LANGUAGE_METADATA], signal });
  }
}

// The scan's request, checked
function scanRequestOf(body: unknown): ScanFilesRequest {
  const { files, modules } = (body ?? {}) as Record<string, unknown>;
  const checked = filesOf(files, MAX_SCAN_CHARACTERS, 'checked');
  if (modules !== undefined && !(Array.isArray(modules) && modules.every((name) => typeof name === 'string'))) {
    throw new RpcError(Code.INVALID_ARGUMENT, 'modules must be a list of module names');
  }
  return { files: checked, ...(modules !== undefined && { modules: modules as string[] }) };
}

// The review's request, checked, with all the text the vendor gets within MAX_REVIEW_CHARACTERS
function reviewRequestOf(body: unknown): ReviewFilesRequest {
  const { title, description, files, findings, update } = (body ?? {}) as Record<string, unknown>;
  if (typeof title !== 'string' || typeof description !== 'string') {
    throw new RpcError(Code.INVALID_ARGUMENT, 'A review takes the source\'s title and description as text');
  }
  const checked = filesOf(files, Infinity, 'reviewed');
  if (checked.length === 0) {
    throw new RpcError(Code.INVALID_ARGUMENT, 'A review takes at least one file');
  }
  const { files: scanned } = (findings ?? {}) as Partial<CodeScan>;
  if (findings === null || typeof findings !== 'object' || !Array.isArray(scanned)) {
    throw new RpcError(Code.INVALID_ARGUMENT, 'findings must be what Scan gave for the files');
  }
  const changes = update === undefined ? undefined : updateOf(update);
  const size = title.length + description.length + JSON.stringify(findings).length + checked.reduce((sum, { text }) => sum + text.length, 0) +
    (changes === undefined ? 0 : changes.diff.length + changes.commits.reduce((sum, message) => sum + message.length, 0));
  if (size > MAX_REVIEW_CHARACTERS) {
    throw new RpcError(
      Code.INVALID_ARGUMENT,
      `This code is too long for a review: ${count(size)} characters with its findings, over the ${count(MAX_REVIEW_CHARACTERS)} a review can send`,
    );
  }
  return { title, description, files: checked, findings: findings as CodeScan, ...(changes !== undefined && { update: changes }) };
}

function filesOf(value: unknown, limit: number, verb: string): ReviewFile[] {
  if (!Array.isArray(value)) {
    throw new RpcError(Code.INVALID_ARGUMENT, 'files must be a list of files, {path, text}');
  }
  const paths = new Set<string>();
  let size = 0;
  const files = value.map((file: unknown, i): ReviewFile => {
    const { path, text } = (file ?? {}) as Partial<ReviewFile>;
    if (typeof path !== 'string' || path === '' || typeof text !== 'string') {
      throw new RpcError(Code.INVALID_ARGUMENT, `files[${i}] must be a file, {path, text}, with its path and its text`);
    }
    if (paths.has(path)) {
      throw new RpcError(Code.INVALID_ARGUMENT, `Two files are named ${path}`);
    }
    paths.add(path);
    size += text.length;
    return { path, text };
  });
  if (size > limit) {
    throw new RpcError(Code.INVALID_ARGUMENT, `The files hold ${count(size)} characters, over the ${count(limit)} that can be ${verb} at once`);
  }
  return files;
}

function updateOf(value: unknown): ReviewUpdate {
  const { diff, commits } = (value ?? {}) as Partial<ReviewUpdate>;
  if (typeof diff !== 'string' || !Array.isArray(commits) || !commits.every((message) => typeof message === 'string')) {
    throw new RpcError(Code.INVALID_ARGUMENT, 'update must be {diff, commits}, the diff and the commit messages as text');
  }
  return { diff, commits };
}

const count = (characters: number): string => characters.toLocaleString('en');

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

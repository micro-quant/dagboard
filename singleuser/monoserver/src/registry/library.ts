// A library's bricks, from the file the app's build writes for it:
//   python -m bridge_core.library <folder> --browser -o <file>
// bridge-core describes the bricks in CPython, without the modules a browser can't run, so no
// runtime imports a library to list it. The file has no runtime: the one given here runs the
// bricks, such as Pyodide's. The Pyodide host's assets hold these files, with a list of them,
// which the monoserver's worker reads. A default source's archive holds the files of the libraries
// it holds too, as the same build writes them, which the worker reads instead (sources/default.ts).

import { clone, fromJson, type JsonValue } from '@bufbuild/protobuf';
import { FunctionInfoSchema } from '@microquant/contracts/shared/faasd';
import { RuntimeEnvironmentIdSchema, type RuntimeEnvironmentId } from '@microquant/contracts/shared/runtime';
import type { LibraryBrick } from './registry.ts';

/** The file bridge_core.library writes for a library, keys sorted. */
export interface LibraryFile {
  /** Its name in the app, from `[tool.bricks]` in its pyproject.toml, such as `brickutils`. */
  name: string;
  /** Its import package, such as `brickutils`. */
  package: string;
  /** Its distribution and version, such as `microquant-brickutils` and `0.1.0`. */
  distribution: string;
  version: string;
  /** Each brick's module path in the package, and its FunctionInfo in protobuf's JSON, with its fixtures and code. */
  bricks: { path: string; info: JsonValue }[];
  /**
   * The language its bricks are in, which picks the runtime that runs them: `r` for an R library's
   * file, which @microquant/r-bridge's libraryFile writes. Python's files have none.
   */
  language?: string;
}

/**
 * The bricks of a library file, each with `runtime` as its runtime id. Throws on a file that
 * isn't one, naming the brick at fault.
 */
export function loadLibrary(file: unknown, runtime: RuntimeEnvironmentId): LibraryBrick[] {
  const library = file as Partial<LibraryFile> | null;
  for (const key of ['name', 'package', 'distribution', 'version'] as const) {
    if (typeof library?.[key] !== 'string' || library[key] === '') {
      throw new Error(`a library file needs a ${key}`);
    }
  }
  const { name, package: pkg, version, bricks } = library as LibraryFile;
  // The name and the paths make ids, _root.lib/<name>/<path>
  if (name.includes('/') || name.includes('.')) {
    throw new Error(`library ${name}: a library's name has no / or .`);
  }
  if (!Array.isArray(bricks)) {
    throw new Error(`library ${name} has no bricks`);
  }
  return bricks.map(({ path, info }) => {
    if (typeof path !== 'string' || path === '' || path.includes('/')) {
      throw new Error(`library ${name}: ${JSON.stringify(path)} isn't a module path`);
    }
    let parsed;
    try {
      parsed = fromJson(FunctionInfoSchema, info);
    } catch (err) {
      throw new Error(`library ${name}: ${path} isn't a FunctionInfo: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    }
    if (parsed.metadata === undefined) {
      throw new Error(`library ${name}: ${path} has no metadata`);
    }
    parsed.metadata.runtimeEnvId = clone(RuntimeEnvironmentIdSchema, runtime);
    return { library: name, package: pkg, path, info: parsed, version };
  });
}

/** Reads a URL, as the global fetch does. */
export type Fetch = (url: string) => Promise<Response>;

/**
 * How long fetchLibraries waits before each new try of a file whose request failed, as on a dropped
 * connection, or that its server couldn't answer (5xx): the libraries are read once per page, so one
 * failed request would otherwise leave the page with none.
 */
export const LIBRARY_RETRY_MILLISECONDS = [1_000, 4_000];

// A file that isn't there, or whose body isn't JSON, which another try wouldn't change
class Final extends Error {}

/**
 * `fetch`, tried again after each of `retries` when its request fails, as on a dropped connection,
 * or its server answers 5xx: what fetchLibraries does for each file, for a file read once per page.
 * The last answer, or the last failure, is the caller's.
 */
export function retryingFetch(fetch: Fetch, retries: readonly number[] = LIBRARY_RETRY_MILLISECONDS): Fetch {
  return async (url) => {
    for (let attempt = 0; ; attempt++) {
      const answer = await fetch(url).then((response) => ({ response }), (error: unknown) => ({ error }));
      const last = attempt >= retries.length;
      if ('response' in answer && (answer.response.status < 500 || last)) {
        return answer.response;
      }
      if ('error' in answer && last) {
        throw answer.error;
      }
      await new Promise((resolve) => setTimeout(resolve, retries[attempt]));
    }
  };
}

/**
 * The bricks of every library in `folder`, a URL ending in `/` with `index.json`, the list of the
 * libraries' names, and each library's file, `<name>.json`, as the Pyodide host's assets have them
 * in `libraries/`. Each brick gets `runtime` as its runtime id, or, where its file names a language,
 * that language's runtime in `languages`, such as WEBR_R for `r`. A file whose request fails, or
 * whose server answers 5xx, is tried again after each of `retries`. The libraries `skipped` names
 * are left out, and their files aren't read, as where the app reads them elsewhere. Throws on a
 * file it can't read, or whose language has no runtime.
 */
export async function fetchLibraries(
  folder: string, runtime: RuntimeEnvironmentId, fetch: Fetch = globalThis.fetch, languages: Record<string, RuntimeEnvironmentId> = {},
  retries: readonly number[] = LIBRARY_RETRY_MILLISECONDS, skipped: ReadonlySet<string> = new Set(),
): Promise<LibraryBrick[]> {
  const readOnce = async (file: string): Promise<unknown> => {
    const response = await fetch(`${folder}${file}`);
    if (!response.ok) {
      const message = `could not read ${folder}${file}: ${response.status} ${response.statusText}`;
      throw response.status >= 500 ? new Error(message) : new Final(message);
    }
    const text = await response.text();
    try {
      return JSON.parse(text) as unknown;
    } catch (err) {
      throw new Final(`${folder}${file} isn't JSON: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  const read = async (file: string): Promise<unknown> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await readOnce(file);
      } catch (err) {
        if (err instanceof Final || attempt >= retries.length) {
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, retries[attempt]));
      }
    }
  };
  const names = await read('index.json');
  if (!Array.isArray(names) || !names.every((name) => typeof name === 'string')) {
    throw new Error(`${folder}index.json isn't a list of library names`);
  }
  const files = await Promise.all(names.filter((name) => !skipped.has(name)).map((name) => read(`${name}.json`)));
  return files.flatMap((file) => loadLibraryFile(file, runtime, languages));
}

/**
 * The bricks of a library file, as loadLibrary reads them, each with `runtime` as its runtime id,
 * or, where the file names a language, that language's runtime in `languages`, such as WEBR_R for
 * `r`. Throws as loadLibrary does, and on a language with no runtime.
 */
export function loadLibraryFile(file: unknown, runtime: RuntimeEnvironmentId, languages: Record<string, RuntimeEnvironmentId> = {}): LibraryBrick[] {
  const language = (file as Partial<LibraryFile> | null)?.language;
  if (language === undefined) {
    return loadLibrary(file, runtime);
  }
  const own = languages[language];
  if (own === undefined) {
    throw new Error(`library ${String((file as Partial<LibraryFile>).name)} is in ${language}, which no runtime runs here`);
  }
  return loadLibrary(file, own);
}

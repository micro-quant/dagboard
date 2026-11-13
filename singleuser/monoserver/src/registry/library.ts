// A library's bricks, from the file bridge-core writes for it:
//   python -m bridge_core.library <folder> --browser -o <file>
// bridge-core describes the bricks in CPython, without the modules a browser can't run, so no
// runtime imports a library to list it. The file has no runtime: the one given here runs the
// bricks, such as Pyodide's. A default source's repo keeps the file of each Python library it
// holds at each release tag, as `.dagboard/libraries/<name>.json`, which the libraries' release
// script writes, and the monoserver reads it (sources/default.ts).

import { clone, fromJson, type JsonValue } from '@bufbuild/protobuf';
import { FunctionInfoSchema } from '@microquant/contracts/shared/faasd';
import { RuntimeEnvironmentIdSchema, type RuntimeEnvironmentId } from '@microquant/contracts/shared/runtime';
import type { LibraryBrick } from './registry.ts';
import { messageOf } from '../errors.ts';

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
      throw new Error(`library ${name}: ${path} isn't a FunctionInfo: ${messageOf(err)}`, { cause: err });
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

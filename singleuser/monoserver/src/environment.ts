// The managed environments a source's libraries are checked against when the user adds it: the
// managed Python environment, read from the Pyodide host's assets, and the managed R environment,
// read from the webR host's assets the same way: the base, the allow-list and what each of the
// assets' libraries declares. A source whose R library declares a package off it is refused, by
// name, as a Python library that declares one off Python's allow-list is, unless the user accepts
// the difference its preview shows (sources/sources.ts).

import { Code, RpcError } from '@microquant/contracts/rpc';
import { NoEnvironment, type EnvironmentAssets, type PythonEnvironment } from '@microquant/pyodide-host/environment';
import { ENVIRONMENT_FILE, isREnvironment, undeclarable, type REnvironment } from '@microquant/webr-host/environment';

/**
 * The managed Python environment of `assets` as adding a source checks a library against it: none
 * where the assets have no environment.json, as older builds do, and UNAVAILABLE where it
 * couldn't be read, such as offline, so a library that declares packages, or requires a release, is
 * refused rather than added unchecked. The next add reads it again.
 */
export const sourcesEnvironment = (assets: EnvironmentAssets) => (): Promise<PythonEnvironment | undefined> =>
  assets.environment().catch((err: unknown) => {
    if (err instanceof NoEnvironment) {
      return undefined;
    }
    throw new RpcError(
      Code.UNAVAILABLE,
      `The app couldn't read its Python environment to check the library against: ${err instanceof Error ? err.message : String(err)}. Try again`,
    );
  });

/**
 * The R environment of the webR host's assets at `assets`, ending in `/`, read with `fetch` when
 * first asked for: a read that succeeds is kept, and one that fails isn't, so the next call reads it
 * again. It rejects where the assets have none, as older builds do.
 */
export function rEnvironmentAssets(assets: string, fetch: (url: string) => Promise<Response> = globalThis.fetch): () => Promise<REnvironment> {
  let environment: Promise<REnvironment> | undefined;
  return () => {
    environment ??= (async () => {
      const response = await fetch(`${assets}${ENVIRONMENT_FILE}`);
      if (!response.ok) {
        throw new Error(`could not read ${assets}${ENVIRONMENT_FILE}: ${response.status} ${response.statusText}`);
      }
      const value: unknown = await response.json();
      if (!isREnvironment(value)) {
        throw new Error(`${assets}${ENVIRONMENT_FILE} isn't an R environment`);
      }
      return value;
    })().catch((err: unknown) => {
      environment = undefined;
      throw err;
    });
    return environment;
  };
}

/**
 * Throws INVALID_ARGUMENT, naming them, where the R library of the source `title` declares packages
 * in its DESCRIPTION, or in `file`, renv.json, where workspace format 4 declares them, `declared`,
 * that `environment` holds neither in its base nor in its allow-list.
 */
export function refuseRDeclarations(environment: Pick<REnvironment, 'base' | 'packages'>, title: string, declared: readonly string[], file?: string): void {
  const off = undeclarable(environment, declared);
  if (off.length > 0) {
    const where = file === undefined ? `DESCRIPTION declares ${off.join(', ')} in Depends or Imports` : `${file} declares ${off.join(', ')} in packages`;
    throw new RpcError(Code.INVALID_ARGUMENT, `${title}'s ${where}, which ${off.length === 1 ? "isn't" : "aren't"} in dagboard.ai's R environment`);
  }
}

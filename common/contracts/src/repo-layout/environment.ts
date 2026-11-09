// The releases of the managed Python environment a workspace runs on, by name, such as
// `py-2026.10`: which names are releases, their order and the newest of several.

import { RepoLayoutError } from './errors.ts';

// An environment release's name: py-<year>.<month>, and .<n> for a later one in the same month
const ENVIRONMENT_RELEASE = /^py-(\d{4})\.(0[1-9]|1[0-2])(?:\.([1-9]\d{0,5}))?$/u;

/**
 * Whether `name` names a release of the managed Python environment: `py-<year>.<month>`,
 * such as `py-2026.10`, Pyodide's release with our bridge and the default libraries, or
 * `py-2026.10.1` for a later one in the same month.
 */
export const isEnvironmentRelease = (name: string): boolean => ENVIRONMENT_RELEASE.test(name);

/** Release order: below 0 when `a` is older than `b`. Throws a RepoLayoutError for a name that isn't a release's. */
export function compareEnvironmentReleases(a: string, b: string): number {
  const parts = (name: string): number[] => {
    const match = ENVIRONMENT_RELEASE.exec(name);
    if (match === null) {
      throw new RepoLayoutError(`${JSON.stringify(name)} isn't an environment release, such as "py-2026.10"`);
    }
    return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
  };
  const [x, y] = [parts(a), parts(b)];
  return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!;
}

/** The newest of `releases`, or undefined for none. */
export const newestEnvironmentRelease = (releases: Iterable<string>): string | undefined =>
  [...releases].reduce<string | undefined>((newest, release) => (newest === undefined || compareEnvironmentReleases(release, newest) > 0 ? release : newest), undefined);

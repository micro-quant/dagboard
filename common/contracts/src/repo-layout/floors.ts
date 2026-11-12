// A library's version floors, as pyenv.json and renv.json declare them, such as `>=2.2.3`, beside
// the versions an environment release holds. A floor is the oldest version a library's bricks run
// on, so a release whose version is older doesn't meet it. Python's packages order as PEP 440 says,
// and R's as R's `package_version` does, so each language's own tools would agree.

import { RepoLayoutError } from './errors.ts';
import { normalizedPackageName } from './pyenv.ts';

/** The language whose versions a floor names: Python's packages, or R's. */
export type FloorLanguage = 'python' | 'r';

/** A package whose floor an environment's version doesn't meet. */
export interface UnmetFloor {
  /** The package, as the declaration names it. */
  package: string;
  /** Its floor, such as `>=3.1`. */
  floor: string;
  /** The environment's version of it, such as `3.0.2`. */
  version: string;
}

// PEP 440's version, with the spellings it normalizes: an epoch, the release's numbers, a pre-,
// post- or development release, and a local label, which ordering ignores
const PEP440 = new RegExp(
  '^v?(?:(\\d+)!)?(\\d+(?:\\.\\d+)*)'
  + '(?:[-_.]?(a|alpha|b|beta|rc|c|pre|preview)[-_.]?(\\d*))?'
  + '(?:-(\\d+)|[-_.]?(post|rev|r)[-_.]?(\\d*))?'
  + '(?:[-_.]?dev[-_.]?(\\d*))?'
  + '(?:\\+[a-z0-9]+(?:[-_.][a-z0-9]+)*)?$',
  'u',
);

// What a Python version orders by, in turn
type PythonKey = [epoch: number, release: number[], pre: [number, number], post: number, dev: number];

function pythonKey(version: string): PythonKey {
  const match = PEP440.exec(version.trim().toLowerCase());
  if (match === null) {
    throw new RepoLayoutError(`${JSON.stringify(version)} isn't a Python package's version, such as "2.2.3"`);
  }
  const [, epoch, release, pre, preNumber, postImplicit, post, postNumber, devNumber] = match;
  const hasPost = postImplicit !== undefined || post !== undefined;
  const hasDev = devNumber !== undefined;
  // A development release of a version comes before its pre-releases, and a version's own before its post-releases
  const phase: [number, number] = pre !== undefined
    ? [pre.startsWith('a') ? 0 : pre.startsWith('b') ? 1 : 2, Number(preNumber || 0)]
    : hasDev && !hasPost ? [-1, 0] : [3, 0];
  const numbers = release!.split('.').map(Number);
  while (numbers.length > 1 && numbers.at(-1) === 0) numbers.pop();
  return [
    Number(epoch ?? 0), numbers, phase, hasPost ? Number(postImplicit ?? (postNumber || 0)) : -1, hasDev ? Number(devNumber || 0) : Infinity,
  ];
}

/**
 * Compares two Python packages' versions as PEP 440 orders them: below 0 when `a` is older. So
 * 2.10 is newer than 2.9, 3.0 is 3, and 3.1rc1 comes before 3.1. Throws a RepoLayoutError for
 * one that isn't a version.
 */
export function comparePythonVersions(a: string, b: string): number {
  const [x, y] = [pythonKey(a), pythonKey(b)];
  return x[0] - y[0] || compareNumbers(x[1], y[1]) || x[2][0] - y[2][0] || x[2][1] - y[2][1] || x[3] - y[3] || compareInfinite(x[4], y[4]);
}

// Number lists in order, a missing number counting as 0
function compareNumbers(x: readonly number[], y: readonly number[]): number {
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

const compareInfinite = (a: number, b: number): number => (a === b ? 0 : a < b ? -1 : 1);

const R_VERSION = /^[0-9]+([.-][0-9]+)*$/u;

/**
 * Compares two R packages' versions as R's `package_version` does: their numbers, split at `.`
 * and `-`, one by one, where a version that ends first is the older, so 3.8-12 is newer than 3.8.2
 * and 4.6 older than 4.6.0. Throws a RepoLayoutError for one that isn't an R version.
 */
export function compareRPackageVersions(a: string, b: string): number {
  const parts = (version: string): number[] => {
    if (!R_VERSION.test(version)) {
      throw new RepoLayoutError(`${JSON.stringify(version)} isn't an R package's version, such as "3.8-12"`);
    }
    return version.split(/[.-]/u).map(Number);
  };
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === undefined || y[i] === undefined) return x[i] === undefined ? -1 : 1;
    if (x[i] !== y[i]) return x[i]! - y[i]!;
  }
  return 0;
}

/**
 * Whether `version` meets `floor`, a declaration's `>=<version>` or `*`, in `language`'s order:
 * undefined where it can't tell, for a floor of another form or a version that isn't one.
 */
export function meetsFloor(version: string, floor: string, language: FloorLanguage): boolean | undefined {
  if (floor.trim() === '*') return true;
  const [, oldest] = /^\s*>=\s*(\S+)\s*$/u.exec(floor) ?? [];
  if (oldest === undefined) return undefined;
  try {
    return (language === 'python' ? comparePythonVersions : compareRPackageVersions)(version, oldest) >= 0;
  } catch {
    return undefined;
  }
}

/**
 * The packages of `declared`, by name with their floors, as pyenv.json's or renv.json's `packages`
 * hold them, whose floors the versions an environment holds, `environment`, don't meet, in name
 * order. Python's names compare as PEP 503 normalizes them, and R's as they are. A package the
 * environment doesn't hold isn't here, since whether it may be declared at all is another check,
 * and neither is a floor or version this can't compare.
 */
export function compareFloors(
  declared: Readonly<Record<string, string>>, environment: Iterable<{ name: string; version: string }>, language: FloorLanguage,
): UnmetFloor[] {
  const key = (name: string): string => (language === 'python' ? normalizedPackageName(name) : name);
  const versions = new Map([...environment].map(({ name, version }) => [key(name), version]));
  const unmet: UnmetFloor[] = [];
  for (const [name, floor] of Object.entries(declared).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const version = versions.get(key(name));
    if (version !== undefined && meetsFloor(version, floor, language) === false) {
      unmet.push({ package: name, floor, version });
    }
  }
  return unmet;
}

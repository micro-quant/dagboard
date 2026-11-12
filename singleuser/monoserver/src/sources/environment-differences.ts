// Where the environment a source was made in differs from the workspace's, for its preview before
// it's added: the release its library requires and the one its lock says it was made in, beside
// the workspace's; the packages its library declares that the managed Python environment never
// holds; the packages its lock lists of each runtime, beside the app's; and what its R libraries'
// DESCRIPTIONs require, beside the app's R. It proposes the update of the workspace's release
// where the app's is newer and has what the source needs, and says what keeps the source's bricks
// from running here at all, which add() refuses unless the user accepts it.

import { compareEnvironmentReleases, PYENV_FILE, PYPROJECT } from '@microquant/contracts/repo-layout';
import { Code, RpcError } from '@microquant/contracts/rpc';
import type { RuntimeDescriptor } from '@microquant/contracts/shared/runtime';
import type { EnvironmentDifference } from '@microquant/contracts/sources';
import { FORMER_LIBRARY_PACKAGES, undeclarable, type PythonEnvironment } from '@microquant/pyodide-host/environment';
import { meetsRVersion, rVersionText } from '@microquant/r-bridge/description';
import { FORMER_R_LIBRARIES, undeclarable as rUndeclarable, type REnvironment } from '@microquant/webr-host/environment';
import { refuseRDeclarations } from '../environment.ts';
import type { LocatedSource } from './driver.ts';
import type { LockedEnvironment } from './workspace-files.ts';

/** The app's environments that a source's is compared with. */
export interface AppEnvironments {
  /** The managed Python environment, or undefined where the runtime's assets have none. */
  environment: () => Promise<PythonEnvironment | undefined>;
  /** The release of the managed Python environment the workspace runs on. */
  workspaceRelease: () => Promise<string | undefined>;
  /** The runtimes the app runs bricks in. */
  runtimes: () => readonly RuntimeDescriptor[];
  /** The managed R environment's base and allow-list. */
  rEnvironment: () => Promise<Pick<REnvironment, 'base' | 'packages'>>;
}

/** An R library that declares packages off the R environment's base and allow-list, with what it declares, and that environment. */
interface ROff {
  library: string;
  declared: string[];
  environment: Pick<REnvironment, 'base' | 'packages'>;
}

/** What compareEnvironment() found of a source's environment beside the workspace's. */
interface Compared {
  workspace?: string;
  /** The app's own release. */
  app?: string;
  differences: EnvironmentDifference[];
  update?: string;
  /** The packages its library declares off the allow-list. */
  off: string[];
  /** Each R library that declares packages off the R environment's base and allow-list. */
  rOff: ROff[];
  blocked: boolean;
}

/** Where a located source's environment differs from the workspace's, and the update the app proposes. */
export async function compareEnvironment(located: LocatedSource, app: AppEnvironments): Promise<Compared> {
  const environment = await app.environment();
  const release = environment?.release;
  const workspace = (await app.workspaceRelease()) ?? release;
  const off = environment === undefined ? [] : undeclarable(environment, located.packages ?? []);
  const { requiresEnvironment: requires } = located;
  const differences: EnvironmentDifference[] = [
    ...releaseDifferences(requires, located.locked?.release, workspace),
    ...off.map((name): EnvironmentDifference => ({ kind: 'not-allowed', package: name })),
  ];
  const runtimes = app.runtimes();
  differences.push(...lockedPackageDifferences(located.locked?.runtimes ?? [], runtimes));
  const r = await rLibraryDifferences(located, runtimes.find((runtime) => runtime.language === 'r'), app.rEnvironment);
  differences.push(...r.differences);
  const update = proposedUpdate(release, workspace, differences);
  const tooNew = requires !== undefined && release !== undefined && compareEnvironmentReleases(requires, release) > 0;
  return {
    ...(workspace !== undefined && { workspace }), ...(release !== undefined && { app: release }), differences, ...(update !== undefined && { update }),
    off, rOff: r.off, blocked: off.length > 0 || r.off.length > 0 || tooNew,
  };
}

// The release a source's library requires, where it's newer than the workspace's, and the one its
// lock says it was made in, where that's another and differs from the workspace's
function releaseDifferences(requires: string | undefined, made: string | undefined, workspace: string | undefined): EnvironmentDifference[] {
  if (workspace === undefined) {
    return [];
  }
  const differences: EnvironmentDifference[] = [];
  if (requires !== undefined && compareEnvironmentReleases(requires, workspace) > 0) {
    differences.push({ kind: 'newer-release', release: requires, workspace, required: true });
  }
  if (made !== undefined && made !== requires && compareEnvironmentReleases(made, workspace) !== 0) {
    differences.push({ kind: compareEnvironmentReleases(made, workspace) > 0 ? 'newer-release' : 'older-release', release: made, workspace });
  }
  return differences;
}

/**
 * The packages of each language's runtime that earlier releases of the environment held and later
 * ones don't, since they were the default libraries, which come with Start as sources' code: a lock
 * made on an earlier release lists them, and the comparison leaves them out.
 */
const FORMER_LIBRARIES: Record<string, readonly string[]> = { python: FORMER_LIBRARY_PACKAGES, r: FORMER_R_LIBRARIES };

// The packages a source's lock lists of each runtime that the app's runtime of that language
// lacks, or has at another version, by language and then package, but the default libraries that
// earlier releases built in
function lockedPackageDifferences(locked: LockedEnvironment['runtimes'], runtimes: readonly RuntimeDescriptor[]): EnvironmentDifference[] {
  const differences: EnvironmentDifference[] = [];
  for (const { language, packages } of [...locked].sort((a, b) => compareText(a.language, b.language))) {
    const has = new Map(runtimes.find((runtime) => runtime.language === language)?.dependencies.map(({ name, version }) => [name, version]));
    const former = FORMER_LIBRARIES[language] ?? [];
    for (const { name, version } of [...packages].sort((a, b) => compareText(a.name, b.name)).filter(({ name }) => !former.includes(name))) {
      const other = has.get(name);
      if (other === undefined) {
        differences.push({ kind: 'missing', runtime: language, package: name, version });
      } else if (other !== version) {
        differences.push({ kind: 'version', runtime: language, package: name, version, workspace: other });
      }
    }
  }
  return differences;
}

// What a source's R libraries require that the app's R environment and `runtime`, webR's R,
// don't give: each package off the environment's base and allow-list, by library, and each
// version R itself or a package of the runtime doesn't meet
async function rLibraryDifferences(
  located: LocatedSource, runtime: RuntimeDescriptor | undefined, rEnvironment: AppEnvironments['rEnvironment'],
): Promise<{ differences: EnvironmentDifference[]; off: ROff[] }> {
  const libraries = located.rLibraries ?? [];
  if (libraries.length === 0) {
    return { differences: [], off: [] };
  }
  const environment = await rEnvironment();
  const has = new Map(runtime?.dependencies.map(({ name, version }) => [name, version]));
  const differences: EnvironmentDifference[] = [];
  const off: ROff[] = [];
  for (const { name: library, requires } of libraries) {
    const declared = requires.flatMap(({ name }) => (name === 'R' ? [] : [name]));
    const lacking = rUndeclarable(environment, declared);
    if (lacking.length > 0) {
      off.push({ library, declared, environment });
    }
    differences.push(...[...lacking].sort(compareText).map((name): EnvironmentDifference => ({ kind: 'not-allowed', runtime: 'r', library, package: name })));
    for (const { name, version } of [...requires].sort((a, b) => compareText(a.name, b.name))) {
      const other = name === 'R' ? runtime?.languageVersion : has.get(name);
      if (version !== undefined && other !== undefined && !lacking.includes(name) && !meets(other, version)) {
        differences.push({ kind: 'version', runtime: 'r', package: name, version: rVersionText(version), workspace: other });
      }
    }
  }
  return { differences, off };
}

// The app's release, as the update proposed for the workspace, where it's newer than the
// workspace's and has each newer release the source needs
function proposedUpdate(app: string | undefined, workspace: string | undefined, differences: readonly EnvironmentDifference[]): string | undefined {
  const needed = differences.flatMap((difference) => (difference.kind === 'newer-release' ? [difference.release] : []));
  return app !== undefined && workspace !== undefined && compareEnvironmentReleases(app, workspace) > 0 && needed.length > 0
    && needed.every((release) => compareEnvironmentReleases(release, app) <= 0) ? app : undefined;
}

/**
 * Throws for what keeps a source's bricks from running here as they are: a package off either
 * allow-list, or a release newer than the app's.
 */
export function refuseBlocked(located: LocatedSource, { off, rOff, app }: Compared): void {
  if (off.length > 0) {
    throw new RpcError(
      Code.INVALID_ARGUMENT,
      `${located.title}'s ${declaredIn(located)} ${off.join(', ')} in ${packagesKey(located)}, which ${off.length === 1 ? "isn't" : "aren't"} in dagboard.ai's Python environment`,
    );
  }
  for (const { library, declared, environment } of rOff) {
    refuseRDeclarations(environment, `${located.title}'s R library ${library}`, declared);
  }
  const { requiresEnvironment: requires } = located;
  if (requires !== undefined && app !== undefined && compareEnvironmentReleases(requires, app) > 0) {
    throw new RpcError(
      Code.FAILED_PRECONDITION,
      `${located.title}'s ${located.format === 4 ? PYENV_FILE : PYPROJECT} requires Python environment ${requires}, and this app has ${app}: reload when the app offers a newer release`,
    );
  }
}

// The file a source declares its library's packages in, and where in it, as a refusal names them:
// format 3's pyproject.toml, or format 4's pyenv.json
const declaredIn = ({ format }: Pick<LocatedSource, 'format'>): string => `${format === 4 ? PYENV_FILE : PYPROJECT} declares`;
const packagesKey = ({ format }: Pick<LocatedSource, 'format'>): string => (format === 4 ? 'packages' : '[tool.bricks] packages');

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// Whether an R version meets a requirement: one R can't compare, such as a version a runtime
// names in another way, is taken to meet it
function meets(version: string, required: Parameters<typeof meetsRVersion>[1]): boolean {
  try {
    return meetsRVersion(version, required);
  } catch {
    return true;
  }
}

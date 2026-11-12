// Where the environment a source was made in differs from the workspace's, for its preview before
// it's added: the release its libraries require and the one its lock says it was made in, beside
// the workspace's; the packages its library declares that the managed Python environment never
// holds; the oldest version of Python and of each package its library runs on, its floors, beside
// the app's environment release's; the packages its lock lists of each runtime, beside the app's;
// and what its R libraries require, from their DESCRIPTIONs or, in workspace format 4, renv.json,
// beside the app's R, with where a format-4 library's DESCRIPTION doesn't agree with renv.json. It
// proposes the update of the workspace's release where the app's is newer and has what the source
// needs, and says what keeps the source's bricks from running here at all, which add() refuses
// unless the user accepts it: a package off an allow-list, a release newer than the app's, or a
// floor newer than the app's version.
//
// Where the workspace declares its own packages in a pyenv.json, it offers to add there each
// package the source's library declares and the workspace's doesn't, with the source's floor,
// which add() applies as the user confirmed them.

import { compareEnvironmentReleases, compareFloors, meetsFloor, normalizedPackageName, PYENV_FILE, PYPROJECT, RENV_FILE } from '@microquant/contracts/repo-layout';
import { Code, RpcError } from '@microquant/contracts/rpc';
import type { RuntimeDescriptor } from '@microquant/contracts/shared/runtime';
import type { EnvironmentDifference, PackageFix } from '@microquant/contracts/sources';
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
  /** The workspace's own pyenv.json, where its store declares its packages there. Default: none. */
  workspacePyenv?: WorkspacePyenv;
}

/** The workspace's own pyenv.json, where its store keeps one, as workspace format 4 does. */
export interface WorkspacePyenv {
  /** The packages it declares, by name, each with its floor or `*`, or undefined where the workspace has no pyenv.json now. */
  packages(): Promise<Record<string, string> | undefined>;
  /** Adds `packages`, by name, each with its floor or `*`, to it, keeping the rest of the file. */
  add(packages: Record<string, string>): Promise<void>;
}

/** An R library that declares packages off the R environment's base and allow-list, with what it declares, and that environment. */
interface ROff {
  library: string;
  declared: string[];
  environment: Pick<REnvironment, 'base' | 'packages'>;
  /** The file it declares them in, renv.json in workspace format 4. Default: its DESCRIPTION. */
  declaredIn?: string;
}

/** A floor of a source's library that the app's environment release doesn't meet, with the file that declares it. */
interface UnmetFloor {
  runtime: 'python' | 'r';
  package: string;
  floor: string;
  version: string;
  file: string;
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
  /** Its floors that the app's environment release doesn't meet. */
  floors: UnmetFloor[];
  /** The packages to offer the workspace's own pyenv.json, in name order. */
  fixes: PackageFix[];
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
  const floors = pythonFloors(located, runtimes.find((runtime) => runtime.language === 'python'));
  differences.push(...floors.map((floor) => floorDifference(floor)));
  differences.push(...lockedPackageDifferences(located.locked?.runtimes ?? [], runtimes));
  const r = await rLibraryDifferences(located, runtimes.find((runtime) => runtime.language === 'r'), app.rEnvironment);
  differences.push(...r.differences);
  floors.push(...r.floors);
  const update = proposedUpdate(release, workspace, differences);
  const tooNew = requires !== undefined && release !== undefined && compareEnvironmentReleases(requires, release) > 0;
  const fixes = await packageFixes(located, environment, app.workspacePyenv);
  return {
    ...(workspace !== undefined && { workspace }), ...(release !== undefined && { app: release }), differences, ...(update !== undefined && { update }),
    off, rOff: r.off, floors, fixes, blocked: off.length > 0 || r.off.length > 0 || tooNew || floors.length > 0,
  };
}

// The floors of a source's Python library that the app's Python runtime, `runtime`, doesn't meet:
// Python's own, then each package's that the runtime holds, in name order
function pythonFloors({ declarations }: LocatedSource, runtime: RuntimeDescriptor | undefined): UnmetFloor[] {
  if (declarations === undefined || runtime === undefined) {
    return [];
  }
  const { file, python, floors } = declarations;
  const unmet: UnmetFloor[] = [];
  if (python !== undefined && runtime.languageVersion !== '' && meetsFloor(runtime.languageVersion, python, 'python') === false) {
    unmet.push({ runtime: 'python', package: 'python', floor: python, version: runtime.languageVersion, file });
  }
  unmet.push(...compareFloors(floors, runtime.dependencies, 'python').map((found) => ({ runtime: 'python' as const, ...found, file })));
  return unmet;
}

const floorDifference = ({ runtime, package: name, floor, version }: UnmetFloor, library?: string): EnvironmentDifference =>
  ({ kind: 'floor', runtime, package: name, floor, version, ...(library !== undefined && { library }) });

// The packages a source's library declares, by normalized name, that the workspace's own
// pyenv.json doesn't, and the managed environment holds, each with the source's floor
async function packageFixes(located: LocatedSource, environment: PythonEnvironment | undefined, own: WorkspacePyenv | undefined): Promise<PackageFix[]> {
  const declared = located.declarations?.packages ?? Object.fromEntries((located.packages ?? []).map((name) => [name, '*']));
  if (own === undefined || Object.keys(declared).length === 0) {
    return [];
  }
  const workspace = await own.packages();
  if (workspace === undefined) {
    return [];
  }
  const has = new Set(Object.keys(workspace).map(normalizedPackageName));
  return Object.entries(declared)
    .filter(([name]) => !has.has(normalizedPackageName(name)) && (environment === undefined || undeclarable(environment, [name]).length === 0))
    .sort(([a], [b]) => compareText(a, b))
    .map(([name, version]) => ({ package: name, version }));
}

/**
 * The packages of a source's preview's fixes that `names` chooses, by name, with their floors,
 * as add() adds them to the workspace's own pyenv.json. Throws INVALID_ARGUMENT for a list that
 * isn't one of names, and for a name that isn't one of the fixes.
 */
export function chosenFixes(located: Pick<LocatedSource, 'title'>, names: unknown, { fixes }: Pick<Compared, 'fixes'>): Record<string, string> {
  if (!Array.isArray(names) || names.some((name) => typeof name !== 'string')) {
    throw new RpcError(Code.INVALID_ARGUMENT, 'addPackages lists packages by name, such as "scipy"');
  }
  const chosen: Record<string, string> = {};
  for (const name of names as string[]) {
    const fix = fixes.find((found) => found.package === name);
    if (fix === undefined) {
      throw new RpcError(Code.INVALID_ARGUMENT, `${name} isn't a package ${located.title}'s library declares and the workspace's ${PYENV_FILE} lacks`);
    }
    chosen[fix.package] = fix.version;
  }
  return chosen;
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
): Promise<{ differences: EnvironmentDifference[]; off: ROff[]; floors: UnmetFloor[] }> {
  const libraries = located.rLibraries ?? [];
  if (libraries.length === 0) {
    return { differences: [], off: [], floors: [] };
  }
  const environment = await rEnvironment();
  const has = new Map(runtime?.dependencies.map(({ name, version }) => [name, version]));
  const differences: EnvironmentDifference[] = [];
  const off: ROff[] = [];
  const floors: UnmetFloor[] = [];
  for (const { path, name: library, requires, declaredIn, mismatches = [] } of libraries) {
    const declared = requires.flatMap(({ name }) => (name === 'R' ? [] : [name]));
    const lacking = rUndeclarable(environment, declared);
    if (lacking.length > 0) {
      off.push({ library, declared, environment, ...(declaredIn !== undefined && { declaredIn }) });
    }
    differences.push(...[...lacking].sort(compareText).map((name): EnvironmentDifference => ({ kind: 'not-allowed', runtime: 'r', library, package: name })));
    for (const { name, version } of [...requires].sort((a, b) => compareText(a.name, b.name))) {
      const other = name === 'R' ? runtime?.languageVersion : has.get(name);
      if (version !== undefined && other !== undefined && !lacking.includes(name) && !meets(other, version)) {
        if (version.operator === '>=') {
          // A floor: the oldest version its bricks run on
          const floor: UnmetFloor = { runtime: 'r', package: name, floor: `>=${version.version}`, version: other, file: declaredIn ?? path };
          floors.push(floor);
          differences.push(floorDifference(floor, library));
        } else {
          differences.push({ kind: 'version', runtime: 'r', package: name, version: rVersionText(version), workspace: other });
        }
      }
    }
    differences.push(...mismatches.map(({ file, package: name, declared: value, described }): EnvironmentDifference => ({
      kind: 'mismatch', runtime: 'r', library, file, ...(name !== undefined && { package: name }), ...(value !== undefined && { declared: value }),
      ...(described !== undefined && { described }),
    })));
  }
  return { differences, off, floors };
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
 * allow-list, a release newer than the app's, or a floor newer than the app's version.
 */
export function refuseBlocked(located: LocatedSource, { off, rOff, floors, app }: Compared): void {
  if (off.length > 0) {
    throw new RpcError(
      Code.INVALID_ARGUMENT,
      `${located.title}'s ${declaredIn(located)} ${off.join(', ')} in ${packagesKey(located)}, which ${off.length === 1 ? "isn't" : "aren't"} in dagboard.ai's Python environment`,
    );
  }
  for (const { library, declared, environment, declaredIn: file } of rOff) {
    refuseRDeclarations(environment, `${located.title}'s R library ${library}`, declared, file);
  }
  const { requiresEnvironment: requires } = located;
  if (requires !== undefined && app !== undefined && compareEnvironmentReleases(requires, app) > 0) {
    const file = located.declarations?.release?.file ?? (located.format === 4 ? PYENV_FILE : PYPROJECT);
    throw new RpcError(
      Code.FAILED_PRECONDITION,
      `${located.title}'s ${file} requires ${file === RENV_FILE ? 'the' : 'Python'} environment ${requires}, and this app has ${app}: reload when the app offers a newer release`,
    );
  }
  if (floors.length > 0) {
    const needs = floors.map(({ runtime, package: name, floor, version, file }) =>
      `${located.title}'s ${file} needs ${name} ${floor}, and dagboard.ai's ${runtime === 'python' ? 'Python' : 'R'} environment has ${version}`);
    throw new RpcError(Code.FAILED_PRECONDITION, needs.join('; '));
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

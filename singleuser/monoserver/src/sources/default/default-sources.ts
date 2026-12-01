// The app's default sources (default.ts): the records a workspace keeps of them, opening each one's
// dagboards in a store of its own, its review of a newer release, and the library code the app
// runs with the commits the workspace reads them at.

import type { JsonObject } from '@bufbuild/protobuf';
import { hostedRepo, type HostedRepo } from '@microquant/contracts/bundles';
import { defaultLibraryBrickIds } from '@microquant/contracts/dgb';
import { dgbPath, SAMPLES_INDEX } from '@microquant/contracts/repo-layout';
import { Code, RpcError } from '@microquant/contracts/rpc';
import type { PackageFile, RLibrary } from '@microquant/contracts/runtime-worker';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import type { RuntimeEnvironmentId } from '@microquant/contracts/shared/runtime';
import { isCommit, parseVersionTag, type DefaultSourcePin, type MissingDefaultSource, type SourceSample } from '@microquant/contracts/sources';
import { libraryPackageFiles } from '@microquant/pyodide-host/library-package';
import { readDgbFile } from '../../bundles/repo.ts';
import { any } from '../../bundles/workspace.ts';
import { messageOf } from '../../errors.ts';
import { isObject } from '../../json.ts';
import { loadLibraryFile } from '../../registry/library.ts';
import { libraryBricksOf, type LibraryBrick, type LibraryBricks } from '../../registry/registry.ts';
import { ObjectStore } from '../../store/object-store.ts';
import { EmptyDriver, OverlayDriver } from '../../store/overlay.ts';
import { changes } from '../bundled.ts';
import type { ConnectionStatus, LocatedSource, SourceConnection, SourceDriver, SourceEvents, SourceRecord, SourceReview } from '../driver.ts';
import type { ListedTree } from '../../bundles/git-hosts.ts';
import type { GitSources } from '../git.ts';
import { TokenNeeded } from '../git-tokens.ts';
import { readSamples } from '../samples.ts';
import type { DefaultLibraryCode, LibraryCode } from './code.ts';
import { isDagboardFile, libraryFilePath, pickDefaultFiles, pythonFolders, rFolders } from './layout.ts';
import { describePython, describeR, dropDescriptions } from './metadata.ts';
import { rLibraryOf } from './r-library.ts';

/** The object a workspace keeps the names of the default sources it was given in, so one the user removed isn't given again. */
export const GIVEN_DEFAULTS = { type: 'google.protobuf.Struct', id: 'workspace.default-sources' };

/** The object type dagboards are stored as. */
const DAGBOARD = 'mq.dagboard.Dagboard';

/**
 * Whether a record of a source is one of the app's default sources': a git source whose details say
 * so, `{"repo", "ref", "commit"?, "default": true, "private"?}`, with its namespace a default
 * source's name. Its commit is the one its ref was first read at.
 */
export const isDefaultRecord = (record: Pick<SourceRecord, 'kind' | 'details'>): boolean => record.kind === 'git' && record.details?.default === true;

/**
 * A default source as the app's build gives it: its pin, and the listing of its repo's tree at the
 * release tag it names, where the build has one, so that a new workspace reads it with no request
 * to its host's API, which allows few requests without an account.
 */
export type ListedDefaultSource = DefaultSourcePin & { tree?: ListedTree };

/** How the default sources describe their libraries' bricks for the registry. */
export interface DefaultSourcesDescriptions {
  /** The runtime Python bricks run in. */
  runtime: RuntimeEnvironmentId;
  /** The runtimes of the bricks of other languages, by language, such as R's. */
  languages?: Record<string, RuntimeEnvironmentId>;
}

export interface DefaultSourcesOptions {
  /** The default sources, as the app's build names them, with their trees' listings where it has them. */
  pins: readonly ListedDefaultSource[];
  /** The git sources' driver, which reads their repos into the workspace's git objects. */
  git: GitSources;
  /** The browser workspace's store, which keeps the git objects, the libraries' metadata and the names of the default sources given. */
  store: ObjectStore;
  /** The app's libraries' bricks, which the samples' dagboards use. Default: none. */
  library?: LibraryBricks;
  /**
   * The library code it keeps up to date with the workspace's default sources, and how it describes
   * their bricks: the workspace's own, which no draft of it has. Default: none.
   */
  code?: { code: LibraryCode; describe: DefaultSourcesDescriptions };
  /** The clock for when a source is given and read. */
  now?: () => Date;
  /** Says why a default source's libraries can't run. Default: nothing. */
  onError?: (pin: DefaultSourcePin, err: unknown) => void;
}

// What the app read of a default source's commit
interface Read {
  commit: string;
  files: Map<string, Uint8Array>;
  dagboards: Map<string, Uint8Array>;
  samples: SourceSample[];
  lastRead: string;
}

/**
 * The app's default sources: the git sources a new workspace starts with, at the release tags the
 * app's build names, whose libraries' bricks the app names `<library>/<module.path>` and runs in the
 * workspace's own hosts, since the app names their repos. Its driver opens a workspace's records of
 * them, and keeps the library code up to date with them.
 */
export class DefaultSources implements SourceDriver {
  readonly kind = 'git';
  readonly untrusted = false;
  private readonly pins: Map<string, ListedDefaultSource>;
  private readonly git: GitSources;
  private readonly store: ObjectStore;
  private readonly library?: LibraryBricks;
  private readonly code?: { code: LibraryCode; describe: DefaultSourcesDescriptions };
  private readonly now: () => Date;
  private readonly onError: (pin: DefaultSourcePin, err: unknown) => void;
  private readonly reads = new Map<string, Promise<Read>>();
  // Each source's code at a commit, by `<name>@<commit>`, and why a source's code can't run, by name
  private readonly codes = new Map<string, Promise<SourceCode>>();
  private readonly codeErrors = new Map<string, string>();
  // The sources whose code couldn't be made since they couldn't be read, by name
  private readonly unread = new Set<string>();
  // Why a source's libraries couldn't be made, by name, while they can't
  private readonly failed = new Map<string, string>();
  // The version tag each reviewed commit was found at, which an update to it takes as its ref
  private readonly reviewed = new Map<string, string>();
  // The module paths each Python library leaves out of the browser, by library, as its code was last made
  private readonly leftOut = new Map<string, readonly string[]>();
  // The records the code was last made from, and the work that makes it, one at a time
  private codeOf?: string;
  private refreshing: Promise<void> = Promise.resolve();
  private latest?: SourceRecord[];
  private keep: (namespace: string, details: JsonObject) => void = () => {};

  constructor({ pins, git, store, library, code, now = () => new Date(), onError = () => {} }: DefaultSourcesOptions) {
    this.pins = new Map(pins.map((pin) => [pin.name, pin]));
    this.git = git;
    this.store = store;
    this.library = library;
    this.code = code;
    this.now = now;
    this.onError = onError;
  }

  /** Has `keep` keep a source's details where a read found its commit, or that its repo is private. */
  attach(keep: (namespace: string, details: JsonObject) => void): void {
    this.keep = keep;
  }

  /** The default sources' names, in the build's order. */
  names(): string[] {
    return [...this.pins.keys()];
  }

  /** Whether `namespace` is a default source's name. */
  has(namespace: string): boolean {
    return this.pins.has(namespace);
  }

  /** A default source's title, or undefined for a namespace that isn't one's. */
  title(namespace: string): string | undefined {
    return this.pins.get(namespace)?.title;
  }

  /** The libraries the default sources hold, by name, whose bricks the app names `<library>/<module.path>`. */
  libraries(): string[] {
    return [...new Set([...this.pins.values()].flatMap(({ libraries }) => libraries))].sort();
  }

  /**
   * Why the app has none of the bricks of `library`, a default source's library, where it couldn't
   * read the source, or make its libraries, from the records it last made them from, such as the
   * host's limit of requests; undefined otherwise, and for another library.
   */
  problemOf(library: string): string | undefined {
    const pin = [...this.pins.values()].find(({ libraries }) => libraries.includes(library));
    return pin === undefined || !this.latest?.some(({ namespace }) => namespace === pin.name) ? undefined : this.failed.get(pin.name);
  }

  /**
   * The module path under which `library`, a default source's Python library, leaves `path`, a
   * brick's module path, out of the browser, as one a browser can't run, such as `feeds.yfinance`
   * for `feeds.yfinance.close_ts`; undefined for a brick it keeps, and before its code is made.
   */
  leftOutOf(library: string, path: string): string | undefined {
    return this.leftOut.get(library)?.find((module) => path === module || path.startsWith(`${module}.`));
  }

  /** The libraries the default source `namespace` holds. */
  librariesOf(namespace: string): string[] {
    return [...(this.pins.get(namespace)?.libraries ?? [])];
  }

  /** The record a workspace keeps of a default source it's given, at the ref the app names. */
  recordOf(pin: DefaultSourcePin): SourceRecord {
    const repo = repoOf(pin);
    return {
      namespace: pin.name, kind: 'git', title: pin.title, access: 'read-only', library: pin.libraries[0]!, location: `https://${pin.repo}`,
      added: this.now().toISOString(), details: { repo: { host: repo.host, path: repo.path }, ref: pin.ref, default: true },
    };
  }

  /**
   * The records to add to a workspace whose default sources' records are `records`: those of the
   * default sources it was never given, which a new workspace, or one made before it had them, gets,
   * once. One the user removed was given, so it's not added again. Undefined when there's none.
   */
  async toGive(records: readonly SourceRecord[]): Promise<SourceRecord[] | undefined> {
    const given = new Set(await this.given());
    const missing = [...this.pins.values()].filter(({ name }) => !given.has(name));
    if (missing.length === 0) {
      return undefined;
    }
    return missing.filter(({ name }) => !records.some(({ namespace }) => namespace === name)).map((pin) => this.recordOf(pin));
  }

  /** Keeps that the workspace was given every default source, once their records are kept. */
  async markGiven(): Promise<void> {
    const names = [...new Set([...(await this.given()), ...this.pins.keys()])].sort();
    await this.store.save({ type: GIVEN_DEFAULTS.type, id: GIVEN_DEFAULTS.id, object: { '@type': GIVEN_DEFAULTS.type, given: names } });
  }

  private async given(): Promise<string[]> {
    const object = await this.store.get(GIVEN_DEFAULTS.type, GIVEN_DEFAULTS.id).then(({ object: found }) => found, () => null);
    const given = object?.given;
    return Array.isArray(given) ? given.filter((name): name is string => typeof name === 'string') : [];
  }

  /** The default sources a workspace whose default sources' records are `records` lacks, which it can add back. */
  missing(records: readonly SourceRecord[]): MissingDefaultSource[] {
    return [...this.pins.values()].filter(({ name }) => !records.some(({ namespace }) => namespace === name))
      .map(({ name, title, repo, ref, libraries }) => ({ name, title, repo, ref, libraries: [...libraries] }));
  }

  locate(): Promise<LocatedSource> {
    return Promise.reject(new RpcError(Code.INVALID_ARGUMENT, 'A default source is added back with AddDefaults, at the release the app names'));
  }

  /**
   * Opens a workspace's default source, from the commit its record keeps, or its ref, read through
   * the git sources' driver: its dagboards in a store of their own, read-only, with the app's ids of
   * its libraries' bricks. Rejects as reading the repo does, UNAUTHENTICATED, with the host to give
   * a token for, where the host shows no such repo without one.
   */
  async open(record: SourceRecord, _workspace?: ObjectStore, events?: SourceEvents): Promise<SourceConnection> {
    const pin = this.pinOf(record);
    const read = await this.read(record, events);
    const store = new ObjectStore({ driver: new OverlayDriver(new EmptyDriver()), persist: async () => false });
    const ids = defaultLibraryBrickIds(new Set(libraryBricksOf(this.library).map(({ library }) => library)));
    try {
      for (const [path, bytes] of read.dagboards) {
        if (path === SAMPLES_INDEX) continue;
        const { id, dagboard, searchMetadata } = readDgbFile(path, bytes, ids);
        await store.save({ type: DAGBOARD, id, object: any(DagboardSchema, DAGBOARD, dagboard), searchMetadata });
      }
    } catch (err) {
      store.close();
      throw err;
    }
    const { repo, hidden } = detailsOf(record);
    return {
      store, library: pin.libraries[0]!, ...(read.samples.length > 0 && { samples: read.samples }),
      status: async (): Promise<ConnectionStatus> => {
        const error = this.codeErrors.get(record.namespace);
        const askToken = hidden && !this.git.hasToken(repo) ? { host: repo.host, to: 'read' as const } : undefined;
        return {
          writable: false, access: 'read-only', lastRead: read.lastRead, version: read.commit, ...(error !== undefined && { error }),
          ...(askToken !== undefined && { askToken }),
        };
      },
      review: () => this.review(record, read),
      close: () => store.close(),
    };
  }

  /** The details that read the default source at `version`, a commit a review answered, with the tag it found it at as its ref. */
  pin(record: SourceRecord, version: string): JsonObject {
    if (!isCommit(version)) {
      throw new RpcError(Code.INVALID_ARGUMENT, `${JSON.stringify(version)} isn't a commit's full sha, which a review of ${record.title} answers`);
    }
    const ref = this.reviewed.get(version) ?? record.details?.ref;
    return { ...record.details, ...(typeof ref === 'string' && { ref }), commit: version };
  }

  /**
   * Makes the library code from the workspace's default sources' records, `records`, at their
   * commits, unless it's made from them already, one at a time: each source's libraries, whose
   * bricks, packages and R libraries replace those the code had. A source that can't be read, or
   * whose libraries can't be described, gives none, and its status says why. Without code to keep,
   * it does nothing.
   */
  refresh(records: readonly SourceRecord[]): Promise<void> {
    if (this.code === undefined) {
      return Promise.resolve();
    }
    this.latest = [...records];
    this.refreshing = this.refreshing.then(() => this.makeCode()).catch(() => {});
    return this.refreshing;
  }

  private async makeCode(): Promise<void> {
    const records = this.latest ?? [];
    const key = records.map((record) => `${record.namespace}@${String(record.details?.commit ?? record.details?.ref)}`).sort().join(' ');
    if (key === this.codeOf) {
      return;
    }
    const made = await Promise.all(records.map(async (record) => {
      try {
        const code = await this.sourceCode(record);
        if (code.undescribed === undefined) {
          this.codeErrors.delete(record.namespace);
        } else {
          this.codeErrors.set(record.namespace, code.undescribed);
        }
        this.failed.delete(record.namespace);
        return { record, code };
      } catch (err) {
        this.codeErrors.set(record.namespace, messageOf(err));
        this.failed.set(record.namespace, messageOf(err));
        if (!this.reads.has(`${record.namespace}@${String(record.details?.commit ?? record.details?.ref)}`)) {
          this.unread.add(record.namespace);
        }
        const pin = this.pins.get(record.namespace);
        if (pin !== undefined) {
          this.onError(pin, err);
        }
        return { record, code: undefined };
      }
    }));
    const { code } = this.code!;
    code.set({
      bricks: made.flatMap(({ code: own }) => own?.bricks ?? []),
      packages: made.flatMap(({ code: own }) => own?.packages ?? []),
      rLibraries: made.flatMap(({ code: own }) => own?.rLibraries ?? []),
    });
    // A source that couldn't be read is read again with the next records, as once its token is given
    this.codeOf = made.every(({ code: own }) => own !== undefined) ? key : undefined;
    const commits = made.flatMap(({ record }) => {
      const commit = record.details?.commit;
      return typeof commit === 'string' ? this.librariesOf(record.namespace).map((library) => `${library}@${commit}`) : [];
    });
    // Once every source is read at a commit, the metadata kept of the others goes
    if (made.every(({ record, code: own }) => own !== undefined && typeof record.details?.commit === 'string')) {
      await dropDescriptions(this.store, new Set(commits)).catch(() => {});
    }
  }

  // The libraries of a default source as the app runs them, at the commit its record reads
  private async sourceCode(record: SourceRecord): Promise<SourceCode> {
    const read = await this.read(record);
    const key = `${record.namespace}@${read.commit}`;
    let code = this.codes.get(key);
    if (code === undefined) {
      code = this.describe(record, read);
      this.codes.set(key, code);
      code.catch(() => this.codes.delete(key));
    }
    return code;
  }

  private async describe(record: SourceRecord, read: Read): Promise<SourceCode> {
    const pin = this.pinOf(record);
    const { runtime, languages = {} } = this.code!.describe;
    const where = `${pin.repo} at ${read.commit.slice(0, 7)}`;
    const paths = [...read.files.keys()];
    const readFile = async (path: string) => read.files.get(path);
    const python = await pythonFolders(paths, readFile, pin.libraries);
    const r = await rFolders(paths, readFile, pin.libraries);
    const bricks: LibraryBrick[] = [];
    const packages: PackageFile[] = [];
    const rLibraries: RLibrary[] = [];
    const undescribed: string[] = [];
    for (const name of pin.libraries) {
      const folder = python.get(name);
      const rFolder = r.get(name);
      if (folder !== undefined) {
        const own = libraryPackageFiles(read.files, folder);
        if (own.length === 0) {
          throw new Error(`${where} has no package ${name} in ${folder.folder || 'its top'}`);
        }
        const described = await describePython(this.store, name, folder.package, read.commit, own, read.files.get(libraryFilePath(name)));
        this.leftOut.set(name, [...folder.browserExclude]);
        bricks.push(...loadLibraryFile(described.file, runtime, languages));
        packages.push(...own);
        undescribed.push(...described.undescribed.map((path) => `${name}.${path}`));
      } else if (rFolder !== undefined) {
        const library = rLibraryOf(read.files, rFolder, where);
        bricks.push(...loadLibraryFile(describeR(library), runtime, languages));
        rLibraries.push(library);
      } else {
        throw new Error(`${where} has no library ${name}: no pyproject.toml or settings.json names it, and no DESCRIPTION's Package is it`);
      }
    }
    // Those not listed are missing, so a dagboard that uses one says so, and the source says why
    return { bricks, packages, rLibraries, ...(undescribed.length > 0 && { undescribed: undescribedText(undescribed, read.commit) }) };
  }

  /** Lets go of what it read. */
  close(): void {
    this.reads.clear();
  }

  // The default source a record is of. Throws for one that isn't
  private pinOf(record: SourceRecord): ListedDefaultSource {
    const pin = this.pins.get(record.namespace);
    if (pin === undefined) {
      throw new RpcError(Code.NOT_FOUND, `${record.title} isn't one of this app's default sources`);
    }
    return pin;
  }

  // The source's files at the commit its record keeps, or its ref, read once, and again after a
  // failure, with its details kept where the read found its commit, or that its repo is private
  private read(record: SourceRecord, events?: SourceEvents): Promise<Read> {
    const pin = this.pinOf(record);
    const { repo, ref, commit, hidden } = detailsOf(record);
    const at = commit ?? ref;
    const key = `${record.namespace}@${at}`;
    let read = this.reads.get(key);
    if (read === undefined) {
      read = this.readRepo(pin, repo, at, hidden).then((found) => {
        // Read now, as once the user gave a token: its code is made again
        if (this.unread.delete(record.namespace)) {
          this.codeErrors.delete(record.namespace);
          if (this.latest !== undefined) {
            void this.refresh(this.latest);
          }
        }
        if (found.commit !== commit || found.private !== hidden) {
          const details = { ...record.details, commit: found.commit, ...(found.private && { private: true }) };
          if (events !== undefined) {
            events.moved(details);
          } else {
            this.keep(record.namespace, details);
          }
        }
        return found;
      });
      this.reads.set(key, read);
      read.catch(() => {
        if (this.reads.get(key) === read) {
          this.reads.delete(key);
        }
      });
    }
    return read;
  }

  private async readRepo(pin: ListedDefaultSource, repo: HostedRepo, ref: string, hidden: boolean): Promise<Read & { private: boolean }> {
    let read;
    try {
      read = await this.git.readPicked(repo, ref, hidden, (paths, readFile) => pickDefaultFiles(paths, readFile, pin.libraries), this.store, pin.tree);
    } catch (err) {
      // The host shows no repo, and no token was sent: a private repo looks so, which the user's token may read
      if (err instanceof RpcError && err.code === Code.NOT_FOUND && !this.git.hasToken(repo)) {
        throw new TokenNeeded(repo, `${pin.repo} isn't public, or isn't there: if it's private, give your ${repo.host} token to read it`);
      }
      throw err;
    }
    const dagboards = new Map([...read.files].filter(([path]) => isDagboardFile(path)));
    const index = dagboards.get(SAMPLES_INDEX);
    return {
      commit: read.commit, files: read.files, dagboards, private: read.private, lastRead: this.now().toISOString(),
      samples: index === undefined ? [] : readSamples(index, (id) => dagboards.has(dgbPath(id))),
    };
  }

  /**
   * What the source's newest release, the newest version tag its repo has above the one it's at,
   * changes from the commit it's read at, file by file, for the user to review; nothing for a
   * source at its repo's newest release.
   */
  private async review(record: SourceRecord, read: Read): Promise<SourceReview> {
    const pin = this.pinOf(record);
    const { repo, ref, hidden } = detailsOf(record);
    const { tags } = await this.git.repoVersions(repo, hidden);
    const at = parseVersionTag(ref);
    const newer = tags.flatMap(({ name, commit }) => {
      const tag = parseVersionTag(name);
      return tag === undefined || tag.library !== undefined || (at !== undefined && compareNumbers(tag.numbers, at.numbers) <= 0) ? [] : [{ name, commit, tag }];
    }).sort((a, b) => compareNumbers(b.tag.numbers, a.tag.numbers));
    const newest = newer[0];
    if (newest === undefined || newest.commit === read.commit) {
      return { from: read.commit, to: read.commit, commits: [], files: [], skipped: [] };
    }
    const after = await this.git.readPicked(repo, newest.commit, hidden, (paths, readFile) => pickDefaultFiles(paths, readFile, pin.libraries), this.store);
    this.reviewed.set(newest.commit, newest.name);
    const commits = await this.git.commitsBetween(repo, read.commit, newest.commit, hidden).catch(() => []);
    return { from: read.commit, to: newest.commit, commits, files: changes(read.files, after.files), skipped: [] };
  }
}

// A source's libraries as the app runs them, and what it says of the bricks the app can't describe
type SourceCode = DefaultLibraryCode & { undescribed?: string };

const compareNumbers = (a: readonly number[], b: readonly number[]): number => a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!;

// What the source says of the bricks the app can't describe at its commit
function undescribedText(bricks: string[], commit: string): string {
  const shown = bricks.slice(0, 5).join(', ');
  return `The repo's description of its library doesn't describe ${bricks.length === 1 ? 'the Logic Brick' : `${bricks.length} Logic Bricks`} ${shown}${bricks.length > 5 ? ', …' : ''} at commit ${commit.slice(0, 7)}, so ${bricks.length === 1 ? "it isn't" : "they aren't"} listed`;
}

// The repo of a default source
function repoOf(pin: DefaultSourcePin): HostedRepo {
  const repo = hostedRepo(`https://${pin.repo}`);
  if (repo === undefined) {
    throw new Error(`${pin.repo}, the default source ${pin.name}'s repo, isn't on GitHub or GitLab`);
  }
  return repo;
}

// Where a default source's record says it is
function detailsOf(record: SourceRecord): { repo: HostedRepo; ref: string; commit?: string; hidden: boolean } {
  const { repo, ref, commit, private: hidden } = record.details ?? {};
  const host = isObject(repo) ? repo.host : undefined;
  const path = isObject(repo) ? repo.path : undefined;
  if ((host !== 'github.com' && host !== 'gitlab.com') || typeof path !== 'string' || typeof ref !== 'string' || (commit !== undefined && (typeof commit !== 'string' || !isCommit(commit)))) {
    throw new Error(`the app's record of ${record.title} doesn't say which repo it is: remove it, and add the default libraries back`);
  }
  return { repo: { host, path }, ref, ...(commit !== undefined && { commit: commit as string }), hidden: hidden === true };
}

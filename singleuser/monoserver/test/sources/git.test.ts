// Git sources, through the port router as backend-worker calls it: a public repo on a fake
// of GitHub's API and raw files, added at its branch's commit, read-only and untrusted, its bricks
// run in hosts of their own, its commit pinned across starts, an update through the diff review in
// this tab and another, with the dagboards it'd put out of sync, copies of its dagboards,
// refused until the user trusts what they carry, which pin its bricks rather than copy them,
// and its bricks in other sources' dagboards, pinned to its commit, whose files the workspace keeps
// until no dagboard pins it, and which a bundle of such a dagboard carries, so another
// workspace runs it offline, and so does a folder, a drive, the account or a GitHub or
// GitLab repo the workspace is kept in, for another browser, and the user's change
// to such a brick, a commit only the workspace has, on a local branch, which the user publishes to
// their fork, a pinned commit as a pinned brick's page names it, the pinned commits
// whose code the user hasn't trusted, which a dagboard's bricks wait on, the dagboards that
// pin it, named before its source is removed, which keeps it unless the user removes it too,
// and the library's other versions, its tags and its branch's head, which a dagboard's bricks move to once the user
// reviewed and trusted them, one dagboard at a time or every dagboard of the workspace that passes its check,
// and back, to an earlier state of the workspace's lock, as its history lists them.

import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { create } from '@bufbuild/protobuf';
import {
  EMPTY_REPO, EXPORT_BUNDLE, GIT_HOSTS_ERROR_DOMAIN, HOST_TOKEN_METADATA, IMPORT_BUNDLE, LIST_SOURCES, PREVIEW_BUNDLE, type DagboardSource,
} from '@microquant/contracts/bundles';
import { singleUserBrickIds, writeDgb } from '@microquant/contracts/dgb';
import { Client, Code, serve, type RpcError } from '@microquant/contracts/rpc';
import { RuntimeEnvironmentIdSchema } from '@microquant/contracts/shared/runtime';
import { STORAGE_DRIVE_TOKEN, STORAGE_SYNC, STORAGE_USE_DRIVE, STORAGE_USE_FOLDER, STORAGE_USE_REPO, type StorageRepo } from '@microquant/contracts/storage';
import {
  SOURCES_ADD, SOURCES_APPLY_LIBRARY_UPDATE, SOURCES_APPLY_UPDATE, SOURCES_CHECK_ENVIRONMENT, SOURCES_CHECK_LIBRARY_UPDATE, SOURCES_COMMIT_GIT_BRICK, SOURCES_COPY_DAGBOARD, SOURCES_GIT_VERSIONS, SOURCES_LIST, SOURCES_NEEDED_LIBRARIES, SOURCES_PINNED_COMMIT,
  SOURCES_PUBLISH_GIT_BRANCH, SOURCES_REMOVE, SOURCES_REVIEW_GIT_VERSION, SOURCES_REVIEW_UPDATE, SOURCES_ROLL_BACK_LOCK, SOURCES_TRUST_GIT_VERSION, CROSS_SOURCE, SOURCES_LOCK_HISTORY,
  SOURCES_ERROR_DOMAIN, SOURCES_PREVIEW, SOURCES_USAGE, NOT_A_WORKSPACE, UNTRUSTED_SOURCE, type SourcePreview, type CommitGitBrickResponse, type GitVersionReview, type GitVersions, type ListSourcesResponse,
  type CopyDagboardResponse, type EnvironmentCheck, type LibraryUpdateCheck, type LibraryUpdateResult, type LockHistory, type LockRollback, type NeededLibraries, type PublishGitBranchResponse, type Source, type SourceUpdateReview,
} from '@microquant/contracts/sources';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { unzip, zip } from '../../src/bundles/files.ts';
import type { Fetch, HostRoots } from '../../src/bundles/git-hosts.ts';
import { metadataFile, pyprojectText } from '../../src/bundles/repo.ts';
import { ENVIRONMENT, type EnvironmentReleases } from '../../src/environments/workspace.ts';
import { createRouter } from '../../src/router.ts';
import { GIT_TYPE } from '../../src/sources/git-objects.ts';
import { GitSources, Sources } from '../../src/sources/index.ts';
import { ObjectStore } from '../../src/store/index.ts';
import { brickMeta, fn, t, v, vmJson } from '../engine/builders.ts';
import { FakeHost, libraryBrick } from '../hosts/fake-host.ts';
import { readPack, writePack } from '../../src/sources/git-pack.ts';
import { pinnedKey, pinObject } from '../../src/sources/pinned.ts';
import { Drives } from '../../src/store/drive/index.ts';
import type { Repos } from '../../src/store/repo/index.ts';
import { FakeAccountFolder, FakeAccountStorage } from '../store/account-fakes.ts';
import { format4Of } from '../format4.ts';
import { FakeDrive, FakeDriveFolder } from '../store/drive-fakes.ts';
import { Lock, ManualTimers, MemoryDeviceStore } from '../store/folder-fakes.ts';
import { MemoryFolder } from '../store/memory-folder.ts';
import { FakeGitServer } from '../store/git-server-fake.ts';
import { FakeGitHub, FakeGitLab } from '../store/repo-fakes.ts';
import { diskFolder } from '../sharing/disk-folder.ts';
import { git } from '../sharing/git.ts';
import { FakeFolders, handle } from './fake-drivers.ts';

const BRICK = brickMeta({ x: t.float }, { '': t.float });
const NOW = '2026-10-21T16:00:00.000Z';
const NAMESPACE = 'github.com/acme/rates';

// fx.convert reads data/fx.csv; the newer commit changes it and its data, adds fx.invert and removes old
const CONVERT = 'def handle(x):\n    return x * rate("data/fx.csv")\n';
const CONVERT_2 = 'def handle(x):\n    return x * rate("data/fx.csv") * 1.0\n';
const INVERT = 'def handle(x):\n    return 1 / x\n';
const OLD = 'def handle(x):\n    return x\n';
// fx.convert as the user changes it, with its import of the library's old
const FORKED = 'from rates.old import handle as old\n\ndef handle(x):\n    return old(x) * 3\n';

const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const FIRST = 'a'.repeat(40);
const SECOND = 'b'.repeat(40);
// A branch that keeps the bricks' metadata, whose second commit drops fx.convert's input and removes old
const KEPT = 'd'.repeat(40);
const KEPT_2 = 'e'.repeat(40);
// FIRST's files with an index of its samples
const SAMPLED = 'f'.repeat(40);
// A commit whose fx.convert imports the browser workspace's library, and fx.own its own and the runtime's
const IMPORTS = '1'.repeat(40);
const IMPORTS_OTHER = 'from workspace.helpers import scale\n\n\ndef handle(x):\n    return scale(x)\n';
const IMPORTS_OWN = 'import math\nfrom rates.fx import rate\nfrom . import table\nfrom examples import math as m\n\n\ndef handle(x):\n    return x\n';

// The FX dagboard, using fx.convert and a library brick, as its file in the repo has it
const FX = writeDgb({
  title: 'FX',
  dagboard: { dag: { nodes: { 1: fn('_private/fx.convert', { x: t.float }, { '': t.float }), 2: fn('_root.lib/examples/math.sqrt', { x: t.float }, { '': t.float }) } } },
} as Parameters<typeof writeDgb>[0], singleUserBrickIds(['examples'], 'rates'));

// Uses old, and nothing out of sync at KEPT
const OLD_DGB = writeDgb({
  title: 'Old',
  dagboard: { dag: { nodes: { 1: fn('_private/old', { x: t.float }, { '': t.float }) } } },
} as Parameters<typeof writeDgb>[0], singleUserBrickIds(['examples'], 'rates'));

// A brick's metadata as `.dagboard/bricks/` keeps it for its code, with these inputs
const PYODIDE = create(RuntimeEnvironmentIdSchema, { org: '_root', bucket: 'lib', name: 'pyodide' });
const kept = (code: string, inputs: Parameters<typeof brickMeta>[0]) => metadataFile(code, { ...brickMeta(inputs, { '': t.float }), runtimeEnvId: PYODIDE });

// The repo's commits: the second on top of the first, and KEPT_2 on top of KEPT
const COMMITS: Record<string, { message: string; parent?: string; files: Map<string, Uint8Array> }> = {
  [FIRST]: {
    message: 'Rates',
    files: new Map([
      ['pyproject.toml', encode(pyprojectText('rates'))], ['README.md', encode('# Rates\n')], ['rates/fx/convert.py', encode(CONVERT)],
      ['rates/old.py', encode(OLD)], ['dagboards/FX.dgb', encode(FX)], ['data/fx.csv', encode('rate\n1.1\n')],
    ]),
  },
  [SECOND]: {
    message: 'Invert rates', parent: FIRST,
    files: new Map([
      ['pyproject.toml', encode(pyprojectText('rates'))], ['README.md', encode('# Rates, inverted\n')], ['rates/fx/convert.py', encode(CONVERT_2)],
      ['rates/fx/invert.py', encode(INVERT)], ['dagboards/FX.dgb', encode(FX)], ['data/fx.csv', encode('rate\n1.2\n')],
    ]),
  },
  [KEPT]: {
    message: 'Rates',
    files: new Map([
      ['pyproject.toml', encode(pyprojectText('rates'))], ['rates/fx/convert.py', encode(CONVERT)], ['.dagboard/bricks/fx/convert.json', await kept(CONVERT, { x: t.float })],
      ['rates/old.py', encode(OLD)], ['.dagboard/bricks/old.json', await kept(OLD, { x: t.float })], ['dagboards/FX.dgb', encode(FX)],
      ['dagboards/Old.dgb', encode(OLD_DGB)],
    ]),
  },
  [KEPT_2]: {
    message: 'Convert without x', parent: KEPT,
    files: new Map([
      ['pyproject.toml', encode(pyprojectText('rates'))], ['rates/fx/convert.py', encode(CONVERT_2)], ['.dagboard/bricks/fx/convert.json', await kept(CONVERT_2, {})],
      ['dagboards/FX.dgb', encode(FX)], ['dagboards/Old.dgb', encode(OLD_DGB)],
    ]),
  },
};

COMMITS[IMPORTS] = {
  message: 'Imports',
  files: new Map([['pyproject.toml', encode(pyprojectText('rates'))], ['rates/fx/convert.py', encode(IMPORTS_OTHER)], ['rates/fx/own.py', encode(IMPORTS_OWN)]]),
};

// FX, with what the gallery shows of it, then a sample the repo has no dagboard for, FX again, and an entry with no id
COMMITS[SAMPLED] = {
  message: 'Samples',
  files: new Map([
    ...COMMITS[FIRST]!.files,
    ['dagboards/index.json', encode(JSON.stringify({
      samples: [
        { id: 'FX', file: 'fx', line: 'Rates, converted.', tags: ['sample', 'fx', 3], credit: 'Made up.', licence: 'None needed.', category: 'Finance' },
        { id: 'Missing', line: 'Not in the repo.' }, { id: 'FX', line: 'Again.' }, { line: 'No id.' },
      ],
    }))],
  ]),
};

// Commits that aren't a workspace's: a Python project's, and a new repo's README alone; then a
// workspace's of a newer format, and one whose lock says it was made with other packages
const PLAIN = '2'.repeat(40);
const README = '3'.repeat(40);
const NEWER = '4'.repeat(40);
const LOCKED = '5'.repeat(40);
const lockOf = (format: number, dependencies: { name: string; version: string }[] = []) => encode(`${JSON.stringify({
  format, edition: 'single-user', libraries: [], environment: 'py-2026.10',
  runtimes: [{ id: '_root.lib/pyodide', language: 'python', languageVersion: '3.14.2', dependencies }],
}, null, 2)}\n`);
COMMITS[PLAIN] = {
  message: 'Code', files: new Map([['pyproject.toml', encode('[project]\nname = "fx"\n')], ['fx/convert.py', encode(CONVERT)], ['dagboards/notes/FX.dgb', encode(FX)]]),
};
COMMITS[README] = { message: 'New', files: new Map([['README.md', encode('# Rates\n')]]) };
COMMITS[NEWER] = { message: 'Newer', files: new Map([...COMMITS[FIRST]!.files, ['.dagboard/lock.json', lockOf(5)]]) };
// The first commit in workspace format 4, its package in logicbricks/python/rates/ and its library named in settings.json
const FORMAT4 = 'f4'.repeat(20);
COMMITS[FORMAT4] = { message: 'Format 4', files: format4Of(COMMITS[FIRST]!.files) };
COMMITS[LOCKED] = {
  message: 'Locked', files: new Map([...COMMITS[FIRST]!.files, ['.dagboard/lock.json', lockOf(3, [{ name: 'pandas', version: '0.1.0' }, { name: 'polars', version: '1.0.0' }])]]),
};

// A commit with an R library beside the Python one, whose DESCRIPTION requires a newer survival than the app's and a package off its R environment
const R_LIBRARY = '6'.repeat(40);
const R_DESCRIPTION = encode('Package: rrates\nVersion: 1.0\nDepends: R (>= 4.4)\nImports: survival (>= 9.0),\n  stats, dplyr\n');
COMMITS[R_LIBRARY] = {
  message: 'R', files: new Map([...COMMITS[FIRST]!.files, ['r/DESCRIPTION', R_DESCRIPTION], ['r/R/rates.R', encode('rate <- function() 1\n')]]),
};

// The same R library in workspace format 4, whose renv.json declares what it needs and doesn't agree with its DESCRIPTION
const R_FORMAT4 = 'f5'.repeat(20);
COMMITS[R_FORMAT4] = {
  message: 'R in format 4',
  files: new Map([
    ...format4Of(COMMITS[FIRST]!.files),
    ['settings.json', encode(JSON.stringify({ format: 4, library: { python: 'rates', r: 'rrates' } }))],
    ['renv.json', encode(JSON.stringify({ format: 4, release: 'py-2026.10', r: '>=4.4', packages: { survival: '>=9.0' } }))],
    ['logicbricks/r/rrates/DESCRIPTION', R_DESCRIPTION], ['logicbricks/r/rrates/R/rates.R', encode('rate <- function() 1\n')],
  ]),
};

// FIRST's files, whose library now requires a newer environment release
const REQUIRING = '7'.repeat(40);
COMMITS[REQUIRING] = {
  message: 'Requires py-2026.11', parent: FIRST,
  files: new Map([...COMMITS[FIRST]!.files, ['pyproject.toml', encode(`${pyprojectText('rates')}requires-environment = "py-2026.11"\n`)]]),
};

// FIRST's files with a new README, and without old: fx.convert computes as at FIRST
const PATCHED = '8'.repeat(40);
COMMITS[PATCHED] = {
  message: 'Drop old', parent: FIRST,
  files: new Map([...COMMITS[FIRST]!.files].filter(([path]) => path !== 'rates/old.py').map(([path, bytes]) => [path, path === 'README.md' ? encode('# Rates, patched\n') : bytes])),
};

// The repo's tags, as GitHub lists them: its version tags, and one that isn't
const TAGS = [
  { name: 'v1.3.0', commit: { sha: KEPT_2 } }, { name: 'nightly', commit: { sha: SECOND } }, { name: 'v1.2.0', commit: { sha: KEPT } },
  { name: 'rates/v1.1.0', commit: { sha: FIRST } },
];

const ROOTS: HostRoots = { githubApi: 'https://api.github.test', githubRaw: 'https://raw.github.test', gitlabApi: 'https://gitlab.test/api/v4' };
const API = `${ROOTS.githubApi}/repos/Acme/Rates`;

// The SHA-1 git names a file's blob by
const blobSha = (bytes: Uint8Array) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

// GitHub's API and raw files for Acme/Rates, whose main branch is at `branches.main`, each file
// listed with its blob's SHA-1, and its tree without its own, which git-objects.test.ts checks; anything
// else is missing. It answers 422 for a ref it hasn't, as GitHub does, and records what it's asked.
function github(branches: Record<string, string>): { fetch: Fetch; asked: string[] } {
  const asked: string[] = [];
  const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
  const fetch: Fetch = async (requested) => {
    asked.push(requested);
    // As GitHub reads a repo's path in any case
    const url = requested.replace(/\/repos\/acme\/rates(?=[/?]|$)/iu, '/repos/Acme/Rates').replace(/^(https:\/\/raw\.github\.test)\/acme\/rates\//iu, '$1/Acme/Rates/');
    if (url === API) {
      return json({ default_branch: 'main' });
    }
    if (url === `${API}/tags?per_page=100`) {
      return json(TAGS);
    }
    if (url.startsWith(`${API}/commits/`)) {
      const ref = decodeURIComponent(url.slice(`${API}/commits/`.length));
      const commit = branches[ref] ?? (ref in COMMITS ? ref : undefined);
      return commit === undefined ? new Response('{"message":"No commit found for SHA"}', { status: 422 }) : new Response(commit);
    }
    const compare = /\/compare\/([0-9a-f]+)\.\.\.([0-9a-f]+)$/.exec(url);
    if (url.startsWith(`${API}/compare/`) && compare !== null) {
      const messages: string[] = [];
      for (let at: string | undefined = compare[2]; at !== undefined && at !== compare[1]; at = COMMITS[at]?.parent) {
        messages.unshift(COMMITS[at]!.message);
      }
      return json({ commits: messages.map((message) => ({ commit: { message } })) });
    }
    for (const [commit, { files }] of Object.entries(COMMITS)) {
      if (url === `${API}/git/trees/${commit}?recursive=1`) {
        return json({ truncated: false, tree: [...files].map(([path, bytes]) => ({ path, type: 'blob', size: bytes.length, mode: '100644', sha: blobSha(bytes) })) });
      }
      const raw = `${ROOTS.githubRaw}/Acme/Rates/${commit}/`;
      const bytes = url.startsWith(raw) ? files.get(url.slice(raw.length)) : undefined;
      if (bytes !== undefined) {
        return new Response(bytes.slice(), { headers: { 'Content-Length': String(bytes.length) } });
      }
    }
    return new Response('{"message":"Not Found"}', { status: 404 });
  };
  return { fetch, asked };
}

let ports: MessagePort[] = [];
const closing: (() => void)[] = [];

afterEach(() => {
  ports.forEach((p) => p.close());
  ports = [];
  closing.splice(0).forEach((close) => close());
});

interface World {
  client: Client;
  /** Where Acme/Rates' main branch is: a test moves it. */
  branches: Record<string, string>;
  asked: string[];
  /** The app's own host, which runs the workspace's bricks and the libraries'. */
  host: FakeHost;
  /** The hosts each git source opened, in order, and how many of them closed. */
  sourceHosts: FakeHost[];
  closed: () => number;
  folders: FakeFolders;
  /** The workspace's store, as the first router has it. */
  store: ObjectStore;
  /** Another router over the same workspace, as the app's next start or another tab has. */
  again(): Client;
  /** The clock of the git driver, NOW until a test moves it. */
  clock: { at: number };
  /** The commits the workspace's git objects keep. */
  commits(): Promise<string[]>;
  /** Another git driver over the fake GitHub, as the routers have. */
  driver(): GitSources;
}

// A router over a workspace in IndexedDB, with the examples library and the git driver over the
// fake GitHub, each of whose sources gets a host of its own that answers its bricks: 1 for
// fx.convert, 2 for its newer code, 3 for fx.invert, 4 for old, and 5 for fx.convert as the user changed it
// and for fx.own
const answer = (n: number) => () => ({ union: { case: 'outputs' as const, value: { items: [{ name: '', value: { union: { case: 'scalar' as const, value: { union: { case: 'float' as const, value: n } } } } }] } } });
const fakeHost = () => new FakeHost({ code: { [CONVERT]: answer(1), [CONVERT_2]: answer(2), [INVERT]: answer(3), [OLD]: answer(4), [FORKED]: answer(5), [IMPORTS_OWN]: answer(5) }, metadata: () => BRICK });
const library = [libraryBrick('examples', 'math.sqrt', BRICK)];

// `wrap` puts another repo's fake in front of Acme/Rates'
function world(wrap: (fetch: Fetch) => Fetch = (fetch) => fetch): World {
  const indexedDB = new IDBFactory();
  const branches = { main: FIRST };
  const { fetch: upstream, asked } = github(branches);
  const fetch = wrap(upstream);
  const host = fakeHost();
  const sourceHosts: FakeHost[] = [];
  let closed = 0;
  const folders = new FakeFolders();
  const clock = { at: Date.parse(NOW) };
  const stores: ObjectStore[] = [];
  const driver = () => new GitSources({
    git: { fetch, roots: ROOTS }, library, now: () => new Date(clock.at),
    hosts: () => {
      const own = fakeHost();
      sourceHosts.push(own);
      return { hosts: new Map([['_root.lib/pyodide', own]]), close: () => (closed += 1) };
    },
  });
  const open = () => {
    const store = new ObjectStore({ indexedDB, persist: async () => true });
    stores.push(store);
    const git = driver();
    const router = createRouter({ store, hosts: new Map([['_root.lib/pyodide', host]]), library, sourceDrivers: [git, folders] });
    closing.push(() => store.close());
    const { port1, port2 } = new MessageChannel();
    ports.push(port1, port2);
    serve(port2, router);
    return new Client(port1);
  };
  const commits = async () => {
    const store = new ObjectStore({ indexedDB, persist: async () => true });
    closing.push(() => store.close());
    return (await store.list(GIT_TYPE, '^git/commit/')).map(({ id }) => id.slice('git/commit/'.length)).sort();
  };
  const client = open();
  return { client, branches, asked, host, sourceHosts, closed: () => closed, folders, store: stores[0]!, again: open, clock, commits, driver };
}

const errorOf = (call: Promise<unknown>): Promise<RpcError> =>
  call.then(() => expect.unreachable('the call should have failed'), (e: unknown) => e as RpcError);

const infoOf = (err: RpcError) => (err.details as { reason: string; domain: string; metadata: Record<string, string> }[])[0];

const add = (client: Client, request: object = { kind: 'git', repo: 'https://github.com/Acme/Rates' }) => client.unary(SOURCES_ADD, request) as Promise<Source>;
const list = async (client: Client) => ((await client.unary(SOURCES_LIST, {})) as ListSourcesResponse).sources;
const code = async (client: Client, functionId: string) => ((await client.unary('mq.faasd.FunctionService/GetFunction', { functionId })) as { code: string }).code;
const bricks = async (client: Client) =>
  Object.keys(((await client.unary('mq.faasd.FunctionService/ListFunctions', { query: '.*', queryIsRegex: true })) as { items: object }).items).sort();
const computed = async (client: Client, functionId: string) => {
  const response = await client.unary('mq.faasd.FunctionService/Compute', { functionId, inputs: vmJson({ x: v.float(1) }) });
  return (response as { outputs: { items: { value: { scalar: { float: number } } }[] } }).outputs.items[0]!.value.scalar.float;
};
const bucket = { org: '_root', name: NAMESPACE, objectType: 'mq.dagboard.Dagboard' };
const commitsAsked = (w: World, ref: string) => w.asked.filter((url) => url === `${API}/commits/${ref}`).length;

describe('a git source', () => {
  it("is added at its branch's commit, published, read-only and untrusted, with its repo's bricks and dagboards", async () => {
    const w = world();
    // Read-write only where the app may write
    expect(await errorOf(add(w.client, { kind: 'git', repo: 'https://github.com/Acme/Rates', access: 'read-write' }))).toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(await add(w.client)).toEqual({
      namespace: NAMESPACE, kind: 'git', title: 'Acme/Rates', access: 'read-only', library: 'rates', published: true,
      location: 'https://github.com/Acme/Rates at main', added: expect.any(String), untrusted: true,
      repo: { host: 'github.com', path: 'Acme/Rates' },
      status: { writable: false, lastRead: NOW, version: FIRST },
    });
    expect(await code(w.client, `${NAMESPACE}/fx.convert`)).toBe(CONVERT);
    expect(await bricks(w.client)).toEqual(['_root.lib/examples/math.sqrt', `${NAMESPACE}/fx.convert`, `${NAMESPACE}/old`]);
    const { object } = await w.client.unary('mq.object_store.SimpleObjectStore/GetObject', { objectRef: { bucket, ref: { objectId: 'FX' } } }) as { object: { dag: { nodes: Record<string, { function: { functionId: string } }> } } };
    expect(Object.values(object.dag.nodes).map((node) => node.function.functionId)).toEqual([`${NAMESPACE}/fx.convert`, '_root.lib/examples/math.sqrt']);

    // Opened from what the add read, and its bricks' metadata read in its own host, not the app's
    expect(commitsAsked(w, 'main')).toBe(2);
    expect(commitsAsked(w, FIRST)).toBe(0);
    expect(w.sourceHosts).toHaveLength(1);
    expect(w.sourceHosts[0]!.requests.map(({ method }) => method)).toEqual(['extractTmpFnMetadata', 'extractTmpFnMetadata']);
    expect(w.host.requests).toEqual([]);

    const refused = await errorOf(w.client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket, objectId: 'FX', object: { '@type': 'mq.dagboard.Dagboard' } }));
    expect(refused).toMatchObject({ code: Code.FAILED_PRECONDITION });
  });

  it("is refused for a URL that isn't a repo's, a ref that can't be one, and a repo or ref the host hasn't", async () => {
    const w = world();
    for (const request of [{}, { repo: 'https://example.com/acme/rates' }, { repo: 'https://github.com/Acme/Rates', ref: 'a..b' }]) {
      expect(await errorOf(add(w.client, { kind: 'git', ...request })), JSON.stringify(request)).toMatchObject({ code: Code.INVALID_ARGUMENT });
    }
    expect(await errorOf(add(w.client, { kind: 'git', repo: 'https://github.com/Acme/Missing' }))).toMatchObject({ code: Code.NOT_FOUND });
    expect(await errorOf(add(w.client, { kind: 'git', repo: 'https://github.com/Acme/Rates', ref: 'nope' }))).toMatchObject({ code: Code.NOT_FOUND });
    expect(await list(w.client)).toHaveLength(1);
  });

  it("is refused for a repo that isn't a dagboard workspace, as a Python project or a new repo's README alone, and for one of a newer format", async () => {
    const w = world();
    for (const ref of [PLAIN, README]) {
      const refused = await errorOf(add(w.client, { kind: 'git', repo: 'https://github.com/Acme/Rates', ref }));
      expect(refused, ref).toMatchObject({
        code: Code.FAILED_PRECONDITION,
        message: "This repo isn't a dagboard workspace: github.com/Acme/Rates has no pyproject.toml with a [tool.bricks] table, nor a workspace's settings.json, which name the library its Logic Bricks are",
      });
      expect(infoOf(refused)).toEqual({ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: NOT_A_WORKSPACE, domain: SOURCES_ERROR_DOMAIN, metadata: { source: 'github.com/Acme/Rates' } });
      expect(await errorOf(w.client.unary(SOURCES_PREVIEW, { kind: 'git', repo: 'https://github.com/Acme/Rates', ref }))).toMatchObject({ code: Code.FAILED_PRECONDITION });
    }
    expect(await errorOf(add(w.client, { kind: 'git', repo: 'https://github.com/Acme/Rates', ref: NEWER }))).toMatchObject({
      code: Code.FAILED_PRECONDITION, message: expect.stringContaining('This repo keeps a workspace of a newer release of the app'),
    });
    expect(await list(w.client)).toHaveLength(1);
  });

  it('is added read-only in workspace format 4, with the same bricks and ids as its format-3 conversion, which run in its own hosts', async () => {
    const w = world();
    const request = { kind: 'git', repo: 'https://github.com/Acme/Rates', ref: FORMAT4 };
    expect(await errorOf(add(w.client, { ...request, access: 'read-write' }))).toMatchObject({
      code: Code.FAILED_PRECONDITION, message: expect.stringContaining("Acme/Rates is in workspace format 4, which this release of the app reads but doesn't write yet"),
    });
    expect(await add(w.client, request)).toMatchObject({ namespace: NAMESPACE, access: 'read-only', library: 'rates', status: { writable: false, version: FORMAT4 } });
    expect(await code(w.client, `${NAMESPACE}/fx.convert`)).toBe(CONVERT);
    expect(await bricks(w.client)).toEqual(['_root.lib/examples/math.sqrt', `${NAMESPACE}/fx.convert`, `${NAMESPACE}/old`]);
    expect(await computed(w.client, `${NAMESPACE}/fx.convert`)).toBe(1);
  });

  it("is previewed with the packages its lock lists beside the app's runtime's, and added at that commit", async () => {
    const w = world();
    const request = { kind: 'git', repo: 'https://github.com/Acme/Rates', ref: LOCKED };
    const preview = await w.client.unary(SOURCES_PREVIEW, request) as SourcePreview;
    expect(preview).toEqual({
      title: 'Acme/Rates', library: 'rates', location: `https://github.com/Acme/Rates at ${LOCKED}`, access: 'read-only', blocked: false,
      differences: [
        { kind: 'version', runtime: 'python', package: 'pandas', version: '0.1.0', workspace: expect.any(String) },
        { kind: 'missing', runtime: 'python', package: 'polars', version: '1.0.0' },
      ],
    });
    expect(await list(w.client)).toHaveLength(1);
    expect(await add(w.client, request)).toMatchObject({ namespace: NAMESPACE, status: { version: LOCKED } });
  });

  it("is previewed in workspace format 4 with what its renv.json declares, and where its DESCRIPTION disagrees", async () => {
    const w = world();
    const request = { kind: 'git', repo: 'https://github.com/Acme/Rates', ref: R_FORMAT4 };
    expect(await w.client.unary(SOURCES_PREVIEW, request)).toMatchObject({
      library: 'rates', blocked: true,
      differences: [
        { kind: 'floor', runtime: 'r', package: 'survival', floor: '>=9.0', version: expect.any(String), library: 'rrates' },
        { kind: 'mismatch', runtime: 'r', library: 'rrates', file: 'renv.json', package: 'dplyr', described: '*' },
      ],
    });
    expect(await errorOf(add(w.client, request))).toMatchObject({
      code: Code.FAILED_PRECONDITION, message: expect.stringContaining("Acme/Rates's renv.json needs survival >=9.0, and dagboard.ai's R environment has"),
    });
  });

  it("is previewed with what its R library's DESCRIPTION requires beside the app's R, read from its host and kept nowhere", async () => {
    const w = world();
    const request = { kind: 'git', repo: 'https://github.com/Acme/Rates', ref: R_LIBRARY };
    const differences = [
      { kind: 'not-allowed', runtime: 'r', library: 'rrates', package: 'dplyr' },
      { kind: 'floor', runtime: 'r', package: 'survival', floor: '>=9.0', version: expect.any(String), library: 'rrates' },
    ];
    expect(await w.client.unary(SOURCES_PREVIEW, request)).toMatchObject({ library: 'rates', differences, blocked: true });
    // The commit the workspace keeps now keeps no DESCRIPTION, so a preview of it reads its host again
    expect(await w.commits()).toContain(R_LIBRARY);
    expect(await w.client.unary(SOURCES_PREVIEW, request)).toMatchObject({ differences, blocked: true });
    expect(w.asked.filter((url) => url.endsWith('/r/DESCRIPTION'))).toHaveLength(2);
    const blobs = async (bytes: Uint8Array) => (await w.store.list('google.protobuf.BytesValue', `^${blobSha(bytes)}$`)).length;
    expect([await blobs(R_DESCRIPTION), await blobs(encode(CONVERT))]).toEqual([0, 1]);

    expect(await errorOf(add(w.client, request))).toMatchObject({
      code: Code.INVALID_ARGUMENT, message: "Acme/Rates's R library rrates's DESCRIPTION declares dplyr in Depends or Imports, which isn't in dagboard.ai's R environment",
    });
    expect(await add(w.client, { ...request, acceptDifferences: true })).toMatchObject({ namespace: NAMESPACE, status: { version: R_LIBRARY } });
    // Its bricks are read as a source without an R library's are
    expect(await code(w.client, `${NAMESPACE}/fx.convert`)).toBe(CONVERT);
  });

  it("runs its bricks in its own hosts, with its own data files, which close as it's removed", async () => {
    const w = world();
    await add(w.client);
    expect(await computed(w.client, `${NAMESPACE}/fx.convert`)).toBe(1);
    const ran = w.sourceHosts[0]!.requests.find(({ method }) => method === 'computeTmpFn');
    expect(ran?.method === 'computeTmpFn' && ran.files.map(({ path, bytes }) => [path, decode(bytes)])).toEqual([['fx.csv', 'rate\n1.1\n']]);
    // An edit of it runs there too
    const edit = await w.client.unary('mq.faasd.FunctionService/ComputeCode', {
      runtimeEnvId: { org: '_root', bucket: 'lib', name: 'pyodide' }, functionId: `${NAMESPACE}/fx.convert`, code: INVERT, inputs: vmJson({ x: v.float(1) }),
    });
    expect(edit).toMatchObject({ functionId: `${NAMESPACE}/fx.convert` });
    expect(w.sourceHosts[0]!.requests.filter(({ method }) => method === 'computeTmpFn')).toHaveLength(2);
    expect(w.host.requests).toEqual([]);

    expect(w.closed()).toBe(0);
    await w.client.unary(SOURCES_REMOVE, { namespace: NAMESPACE });
    await vi.waitFor(() => expect(w.closed()).toBe(1));
  });

  it('lists the samples its dagboards/index.json names that it has, in the index\'s order, and none without one', async () => {
    const w = world();
    const sample = { id: 'FX', line: 'Rates, converted.', tags: ['sample', 'fx'], credit: 'Made up.', licence: 'None needed.' };
    expect(await add(w.client, { kind: 'git', repo: 'https://github.com/Acme/Rates', ref: SAMPLED })).toMatchObject({ samples: [sample] });
    expect((await list(w.client))[1]!.samples).toEqual([sample]);
    // At the next start too, from the commit it's pinned to
    expect((await list(w.again()))[1]!.samples).toEqual([sample]);

    const other = world();
    await add(other.client);
    expect((await list(other.client))[1]).not.toHaveProperty('samples');
  });

  it("stays at its commit, at the next start too, when its branch moves, read from the workspace's git objects", async () => {
    const w = world();
    await add(w.client);
    w.branches.main = SECOND;
    const asked = w.asked.length;
    const later = w.again();
    expect(await code(later, `${NAMESPACE}/fx.convert`)).toBe(CONVERT);
    expect((await list(later))[1]).toMatchObject({ status: { version: FIRST } });
    // From the workspace's git objects, without asking GitHub again
    expect(w.asked.slice(asked)).toEqual([]);
  });
});

describe("a git source's update", () => {
  it('is reviewed as the commits and the files they change, and read once the user applies it, in the other tabs too', async () => {
    const w = world();
    await add(w.client);
    const other = w.again();
    expect(await code(other, `${NAMESPACE}/fx.convert`)).toBe(CONVERT);
    w.branches.main = SECOND;

    const review = await w.client.unary(SOURCES_REVIEW_UPDATE, { namespace: NAMESPACE }) as SourceUpdateReview;
    expect(review).toEqual({
      namespace: NAMESPACE, from: FIRST, to: SECOND, commits: ['Invert rates'], skipped: [],
      // The repo keeps no brick's metadata, so the app checks none
      outOfSync: [],
      // What the app reads of the repo, so not its README
      files: [
        { path: 'data/fx.csv', change: 'changed' },
        { path: 'rates/fx/convert.py', change: 'changed', diff: expect.stringContaining('+    return x * rate("data/fx.csv") * 1.0'), text: CONVERT_2 },
        { path: 'rates/fx/invert.py', change: 'added', diff: expect.stringContaining('+    return 1 / x'), text: INVERT },
        { path: 'rates/old.py', change: 'removed', diff: expect.stringContaining('-    return x') },
      ],
    });
    expect(review.files[1]!.diff).toContain('--- a/rates/fx/convert.py\n+++ b/rates/fx/convert.py\n');
    // Nothing changes until it's applied
    expect(await code(w.client, `${NAMESPACE}/fx.convert`)).toBe(CONVERT);

    expect(await w.client.unary(SOURCES_APPLY_UPDATE, { namespace: NAMESPACE, version: SECOND })).toMatchObject({ status: { version: SECOND } });
    expect(await code(w.client, `${NAMESPACE}/fx.convert`)).toBe(CONVERT_2);
    expect(await bricks(w.client)).toEqual(['_root.lib/examples/math.sqrt', `${NAMESPACE}/fx.convert`, `${NAMESPACE}/fx.invert`]);
    expect(await computed(w.client, `${NAMESPACE}/fx.invert`)).toBe(3);
    // Read from what the review read, in hosts of its own, and the old ones closed
    expect(w.asked.filter((url) => url === `${API}/git/trees/${SECOND}?recursive=1`)).toHaveLength(1);
    expect(w.closed()).toBeGreaterThanOrEqual(1);
    // The other tab reads it there once its record changes, and so does the next start
    await vi.waitFor(async () => expect(await code(other, `${NAMESPACE}/fx.convert`)).toBe(CONVERT_2));
    expect((await list(w.again()))[1]).toMatchObject({ status: { version: SECOND } });

    // Nothing newer now
    expect(await w.client.unary(SOURCES_REVIEW_UPDATE, { namespace: NAMESPACE })).toMatchObject({ from: SECOND, to: SECOND, commits: [], files: [] });

    // The workspace keeps a commit the source left for an hour after it was read, and the one it's at until it's removed
    expect(await w.commits()).toEqual([FIRST, SECOND]);
    w.clock.at += 2 * 60 * 60 * 1000;
    await w.client.unary(SOURCES_APPLY_UPDATE, { namespace: NAMESPACE, version: FIRST });
    expect(await code(w.client, `${NAMESPACE}/fx.convert`)).toBe(CONVERT);
    expect(await w.commits()).toEqual([FIRST]);
    await w.client.unary(SOURCES_REMOVE, { namespace: NAMESPACE });
    expect(await w.commits()).toEqual([]);
  });

  it('keeps the environment release its library requires at the commit applied, which the workspace names as a need', async () => {
    const w = world();
    await add(w.client);
    // As the workspace's environment reads them, from the sources' records
    const requiring = async () => {
      const sources = new Sources({ browser: w.store, libraries: () => ['examples'] });
      try {
        return await sources.requiringLibraries();
      } finally {
        sources.close();
      }
    };
    expect(await requiring()).toEqual([]);

    w.branches.main = REQUIRING;
    await w.client.unary(SOURCES_APPLY_UPDATE, { namespace: NAMESPACE, version: REQUIRING });
    expect(await requiring()).toEqual([{ name: 'rates', source: NAMESPACE, release: 'py-2026.11' }]);

    // And none once it's back at a commit that requires none
    await w.client.unary(SOURCES_APPLY_UPDATE, { namespace: NAMESPACE, version: FIRST });
    expect(await requiring()).toEqual([]);
  });

  it('lists the dagboards whose nodes it would put out of sync with their bricks, by the metadata the repo keeps', async () => {
    const w = world();
    w.branches.main = KEPT;
    await add(w.client);
    w.branches.main = KEPT_2;
    const review = await w.client.unary(SOURCES_REVIEW_UPDATE, { namespace: NAMESPACE }) as SourceUpdateReview;
    // FX wires fx.convert's x, which the update removes, and Old uses old, which it removes
    expect(review.outOfSync).toEqual([{ id: 'FX', bricks: ['_private/fx.convert'] }, { id: 'Old', bricks: ['_private/old'] }]);
    // Nothing changes until it's applied
    expect(await code(w.client, `${NAMESPACE}/fx.convert`)).toBe(CONVERT);
  });

  it("is refused for a version that isn't a commit, or that the app can't read, which leaves it where it was, and for a kind with no versions", async () => {
    const w = world();
    await add(w.client);
    expect(await errorOf(w.client.unary(SOURCES_APPLY_UPDATE, { namespace: NAMESPACE, version: 'main' }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect(await errorOf(w.client.unary(SOURCES_APPLY_UPDATE, { namespace: NAMESPACE, version: 'c'.repeat(40) }))).toMatchObject({ code: Code.UNAVAILABLE });
    expect((await list(w.client))[1]).toMatchObject({ status: { version: FIRST } });
    expect(await code(w.client, `${NAMESPACE}/fx.convert`)).toBe(CONVERT);
    expect(await errorOf(w.client.unary(SOURCES_REVIEW_UPDATE, { namespace: 'nowhere' }))).toMatchObject({ code: Code.NOT_FOUND });

    w.folders.place('Rates', { library: 'mine' });
    await add(w.client, { kind: 'folder', folder: handle('Rates') });
    expect(await errorOf(w.client.unary(SOURCES_REVIEW_UPDATE, { namespace: 'mine' }))).toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(await errorOf(w.client.unary(SOURCES_APPLY_UPDATE, { namespace: 'mine', version: SECOND }))).toMatchObject({ code: Code.FAILED_PRECONDITION });
  });
});

describe("a dagboard's copy out of a git source", () => {
  it("is refused until the user trusts what a dry run shows it carries, pins the source's bricks it uses rather than copying them, and records where it came from", async () => {
    const w = world();
    await add(w.client);
    const copy = { from: NAMESPACE, id: 'FX', to: 'workspace' };
    const refused = await errorOf(w.client.unary(SOURCES_COPY_DAGBOARD, copy));
    expect(refused).toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(infoOf(refused)).toEqual({
      '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: UNTRUSTED_SOURCE, domain: SOURCES_ERROR_DOMAIN, metadata: { source: NAMESPACE },
    });
    const pinned = `${NAMESPACE}@${FIRST}/fx.convert`;
    const carried = { pinned: [{ from: `${NAMESPACE}/fx.convert`, to: pinned }], data: [{ path: 'fx.csv', state: 'copy' }] };
    expect(await w.client.unary(SOURCES_COPY_DAGBOARD, { ...copy, dryRun: true })).toEqual({ id: 'FX', ...carried });
    // A dry run keeps no commit
    expect(await w.store.get(pinnedKey(NAMESPACE, FIRST).type, pinnedKey(NAMESPACE, FIRST).id).catch(() => undefined)).toBeUndefined();

    expect(await w.client.unary(SOURCES_COPY_DAGBOARD, { ...copy, trust: true })).toEqual({ id: 'FX', ...carried });
    // Use: the workspace keeps the source's commit, trusted, as the library's one version
    const key = pinnedKey(NAMESPACE, FIRST);
    expect((await w.store.get(key.type, key.id)).object).toMatchObject({ repo: NAMESPACE, commit: FIRST, trusted: expect.any(String) });
    const { object } = await w.client.unary('mq.object_store.SimpleObjectStore/GetObject', {
      objectRef: { bucket: { org: '_root', name: '_private', objectType: 'mq.dagboard.Dagboard' }, ref: { objectId: 'FX' } },
    }) as { object: { dag: { nodes: Record<string, { function: { functionId: string } }> } } };
    expect(Object.values(object.dag.nodes).map((node) => node.function.functionId)).toEqual([pinned, '_root.lib/examples/math.sqrt']);
    // No brick's code was copied: the pinned commit runs in hosts of its own
    expect(await bricks(w.client)).not.toContain('_private/fx.convert');
    expect(await computed(w.client, pinned)).toBe(1);
    expect(w.host.requests).toEqual([]);
    const sources = await w.client.unary(LIST_SOURCES, {}) as DagboardSource[];
    expect(sources).toEqual([{
      dagboard: 'FX', file: 'github.com/Acme/Rates', origin: { kind: 'git', repo: { host: 'github.com', path: 'Acme/Rates' }, ref: 'main', commit: FIRST },
      trusted: expect.any(String), bricks: {}, changed: [],
    }]);
  });
});

describe("a git source's brick in another source's dagboard", () => {
  const PINNED = `${NAMESPACE}@${FIRST}/fx.convert`;
  const dagboardUsing = (...ids: string[]) => ({
    '@type': 'mq.dagboard.Dagboard', dag: { nodes: Object.fromEntries(ids.map((id, i) => [i + 1, fn(id, { x: t.float }, { '': t.float })])) }, tabs: [{ name: 'Main' }],
  });
  const put = (client: Client, name: string, objectId: string, object: object) =>
    client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket: { org: '_root', name, objectType: 'mq.dagboard.Dagboard' }, objectId, object });
  const remove = (client: Client, name: string, objectId: string) =>
    client.unary('mq.object_store.SimpleObjectStore/DeleteObject', { bucket: { org: '_root', name, objectType: 'mq.dagboard.Dagboard' }, ref: { objectId } });
  const functionIds = async (client: Client, name: string, objectId: string) => {
    const { object } = await client.unary('mq.object_store.SimpleObjectStore/GetObject', {
      objectRef: { bucket: { org: '_root', name, objectType: 'mq.dagboard.Dagboard' }, ref: { objectId } },
    }) as { object: { dag: { nodes: Record<string, { function: { functionId: string } }> } } };
    return Object.values(object.dag.nodes).map((node) => node.function.functionId);
  };
  const kept = async (w: World, commit = FIRST) => {
    const key = pinnedKey(NAMESPACE, commit);
    return (await w.store.get(key.type, key.id).then(({ object }) => object, () => undefined)) as Record<string, unknown> | undefined;
  };

  afterEach(() => {
    vi.useRealTimers();
  });

  it("is pinned to the commit the source is at, and the workspace keeps that commit's files, which run in hosts of their own", async () => {
    const w = world();
    await add(w.client);
    await put(w.client, '_private', 'Pricing', dagboardUsing(`${NAMESPACE}/fx.convert`, '_root.lib/examples/math.sqrt'));
    expect(await functionIds(w.client, '_private', 'Pricing')).toEqual([PINNED, '_root.lib/examples/math.sqrt']);
    // Kept trusted, since the user added the source, and with no tag, since main is a branch
    expect(await kept(w)).toEqual({
      '@type': 'google.protobuf.Struct', repo: NAMESPACE, commit: FIRST, kept: expect.any(String), trusted: expect.any(String),
    });
    // Read once, when the source was added
    expect(w.asked.filter((url) => url === `${API}/git/trees/${FIRST}?recursive=1`)).toHaveLength(1);

    const hosts = w.sourceHosts.length;
    expect(await code(w.client, PINNED)).toBe(CONVERT);
    expect(await computed(w.client, PINNED)).toBe(1);
    // In hosts of its own, with its data files, and never the app's
    expect(w.sourceHosts).toHaveLength(hosts + 1);
    const ran = w.sourceHosts.at(-1)!.requests.find(({ method }) => method === 'computeTmpFn');
    expect(ran?.method === 'computeTmpFn' && ran.files.map(({ path, bytes }) => [path, decode(bytes)])).toEqual([['fx.csv', 'rate\n1.1\n']]);
    expect(w.host.requests).toEqual([]);
    // Saved again unchanged
    await put(w.client, '_private', 'Pricing', dagboardUsing(PINNED));
    expect(await functionIds(w.client, '_private', 'Pricing')).toEqual([PINNED]);
    // A commit the workspace doesn't keep is no brick
    expect(await errorOf(code(w.client, `${NAMESPACE}@${SECOND}/fx.convert`))).toMatchObject({
      code: Code.NOT_FOUND, message: expect.stringContaining(`${NAMESPACE} at ${SECOND}, which \`fx.convert\` is pinned to, isn't kept in this workspace`),
    });
  });

  it("keeps the pinned commit after the source moves to a newer one, or is removed, without reading the repo again", async () => {
    const w = world();
    await add(w.client);
    await put(w.client, '_private', 'Pricing', dagboardUsing(`${NAMESPACE}/fx.convert`));
    w.branches.main = SECOND;
    await w.client.unary(SOURCES_APPLY_UPDATE, { namespace: NAMESPACE, version: SECOND });
    expect(await computed(w.client, `${NAMESPACE}/fx.convert`)).toBe(2);
    expect(await computed(w.client, PINNED)).toBe(1);

    // The git objects keep the commit the dagboard pins, and drop the one only the source was at
    w.clock.at += 2 * 60 * 60 * 1000;
    await w.client.unary(SOURCES_REMOVE, { namespace: NAMESPACE });
    expect(await w.commits()).toEqual([FIRST]);
    const asked = w.asked.length;
    const later = w.again();
    expect(await functionIds(later, '_private', 'Pricing')).toEqual([PINNED]);
    expect(await computed(later, PINNED)).toBe(1);
    expect(w.asked).toHaveLength(asked);
  });

  it("names the dagboards that pin it before its source is removed, and, removed too, leaves their bricks missing, but for the user's own commits", async () => {
    const w = world();
    await add(w.client);
    w.folders.place('Models', { library: 'models' });
    await add(w.client, { kind: 'folder', folder: handle('Models') });
    await put(w.client, '_private', 'Pricing', dagboardUsing(`${NAMESPACE}/fx.convert`));
    await put(w.client, 'models', 'Hedging', dagboardUsing(`${NAMESPACE}/fx.convert`, 'models/ols'));
    await put(w.client, '_private', 'Plain', dagboardUsing('_root.lib/examples/math.sqrt'));
    // A commit of the user's own on the library, which only the workspace has
    const LOCAL = 'c'.repeat(40);
    const key = pinnedKey(NAMESPACE, LOCAL);
    await w.store.save({ type: key.type, id: key.id, object: pinObject({ repo: NAMESPACE, commit: LOCAL, local: true, kept: NOW, trusted: NOW }) });
    await put(w.client, '_private', 'Forked', dagboardUsing(`${NAMESPACE}@${LOCAL}/fx.convert`));

    expect(await w.client.unary(SOURCES_USAGE, { namespace: NAMESPACE })).toEqual({
      namespace: NAMESPACE, using: [{ source: 'workspace', id: 'Pricing' }, { source: 'models', id: 'Hedging' }], own: ['FX'],
    });

    w.clock.at += 2 * 60 * 60 * 1000;
    await w.client.unary(SOURCES_REMOVE, { namespace: NAMESPACE, removePinned: true });
    expect(await kept(w)).toBeUndefined();
    expect(await kept(w, LOCAL)).toMatchObject({ local: true });
    expect(await w.commits()).toEqual([]);
    // The dagboards still name the commit, whose bricks are missing now, at the next start too
    expect(await functionIds(w.client, '_private', 'Pricing')).toEqual([PINNED]);
    expect(await errorOf(computed(w.client, PINNED))).toMatchObject({ code: Code.NOT_FOUND });
    expect(await errorOf(computed(w.again(), PINNED))).toMatchObject({ code: Code.NOT_FOUND });
  });

  it("is pinned from its id alone, as a dagboard's copy out of the source pins it, and no other source's is", async () => {
    const w = world();
    await add(w.client);
    const sources = new Sources({ browser: w.store, drivers: [w.driver()], libraries: () => ['examples'] });
    closing.push(() => sources.close());
    expect(await sources.pinnedReference(`${NAMESPACE}/fx.convert`)).toBe(PINNED);
    expect(await kept(w)).toMatchObject({ repo: NAMESPACE, commit: FIRST, trusted: expect.any(String) });
    expect(await sources.pinnedReference('_private/fx.convert')).toBeUndefined();
    expect(await sources.pinnedReference('_root.lib/examples/math.sqrt')).toBeUndefined();
  });

  it('keeps the tag the source was added at, for display', async () => {
    const w = world();
    w.branches['v1.2.0'] = FIRST;
    await add(w.client, { kind: 'git', repo: 'https://github.com/Acme/Rates', ref: 'v1.2.0' });
    await put(w.client, '_private', 'Pricing', dagboardUsing(`${NAMESPACE}/fx.convert`));
    expect(await kept(w)).toMatchObject({ repo: NAMESPACE, commit: FIRST, tag: 'v1.2.0' });
  });

  it("is pinned in a folder source's dagboard too, while a plain-file source's brick stays refused", async () => {
    const w = world();
    await add(w.client);
    w.folders.place('Models', { library: 'models' });
    await add(w.client, { kind: 'folder', folder: handle('Models') });
    await put(w.client, 'models', 'Pricing', dagboardUsing(`${NAMESPACE}/fx.convert`, 'models/ols'));
    expect(await functionIds(w.client, 'models', 'Pricing')).toEqual([PINNED, 'models/ols']);

    const refused = await errorOf(put(w.client, '_private', 'Mixed', dagboardUsing(`${NAMESPACE}/fx.convert`, 'models/ols')));
    expect(refused).toMatchObject({ code: Code.FAILED_PRECONDITION, message: expect.stringContaining('uses a brick from another source: models/ols.') });
    expect(infoOf(refused)).toMatchObject({ reason: CROSS_SOURCE, metadata: { source: 'workspace', bricks: 'models/ols' } });
  });

  it("is pinned at two commits of one library in one dagboard, each running its own commit's code in hosts of its own", async () => {
    const w = world();
    await add(w.client);
    await put(w.client, '_private', 'Pricing', dagboardUsing(`${NAMESPACE}/fx.convert`));
    w.branches.main = SECOND;
    await w.client.unary(SOURCES_APPLY_UPDATE, { namespace: NAMESPACE, version: SECOND });
    const NEWER = `${NAMESPACE}@${SECOND}/fx.convert`;
    // Picked at the newer commit by its reference, as Replace brick… picks a version. Its nodes
    // take x = 1, so they compute other results at either commit, and the save keeps both
    const computing = (...ids: string[]) => ({
      ...dagboardUsing(), dag: { nodes: Object.fromEntries(ids.map((id, i) => [i + 1, fn(id, { x: { type: t.float, fixture: v.float(1) } }, { '': t.float })])) },
    });
    const hosts = w.sourceHosts.length;
    await put(w.client, '_private', 'Pricing', computing(PINNED, NEWER));
    expect(await functionIds(w.client, '_private', 'Pricing')).toEqual([PINNED, NEWER]);
    expect(await kept(w, SECOND)).toMatchObject({ commit: SECOND, trusted: expect.any(String) });

    expect(await computed(w.client, PINNED)).toBe(1);
    expect(await computed(w.client, NEWER)).toBe(2);
    expect(w.sourceHosts).toHaveLength(hosts + 2);
    const ran = w.sourceHosts.slice(hosts).map((host) => new Set(host.requests.flatMap((request) => (request.method === 'computeTmpFn' ? [request.request.code] : []))));
    expect(ran).toEqual([new Set([CONVERT]), new Set([CONVERT_2])]);
    // Saved again as it is, and kept at both commits after the source moves on
    await put(w.client, '_private', 'Pricing', computing(PINNED, NEWER));
    expect(await functionIds(w.client, '_private', 'Pricing')).toEqual([PINNED, NEWER]);
    expect(await kept(w)).toBeDefined();
    // The lock gives the library neither commit, so the file names each brick by its commit
    const files = unzip(await w.client.unary(EXPORT_BUNDLE, { dagboards: ['Pricing'] }) as Uint8Array);
    expect((JSON.parse(decode(files.get('.dagboard/lock.json')!)) as { commits: object[] }).commits).toEqual([
      expect.not.objectContaining({ library: expect.anything() }), expect.not.objectContaining({ library: expect.anything() }),
    ]);
    expect(decode(files.get('dagboards/Pricing.dgb')!)).toContain(`"${PINNED}"`);
    expect(decode(files.get('dagboards/Pricing.dgb')!)).toContain(`"${NEWER}"`);
  });

  it("is pinned to the commit of its library the workspace runs, after the source moves on, where that commit has the brick", async () => {
    const w = world();
    await add(w.client);
    await put(w.client, '_private', 'Pricing', dagboardUsing(`${NAMESPACE}/fx.convert`));
    w.branches.main = SECOND;
    await w.client.unary(SOURCES_APPLY_UPDATE, { namespace: NAMESPACE, version: SECOND });
    const INVERT_AT_SECOND = `${NAMESPACE}@${SECOND}/fx.invert`;

    // In the dagboard that runs the library at its first commit, and in another dagboard of the workspace
    await put(w.client, '_private', 'Pricing', dagboardUsing(PINNED, `${NAMESPACE}/fx.convert`));
    expect(await functionIds(w.client, '_private', 'Pricing')).toEqual([PINNED, PINNED]);
    await put(w.client, '_private', 'Hedging', dagboardUsing(`${NAMESPACE}/fx.convert`));
    expect(await functionIds(w.client, '_private', 'Hedging')).toEqual([PINNED]);
    expect(await computed(w.client, PINNED)).toBe(1);
    // A brick only the newer commit has takes the commit the source is at
    await put(w.client, '_private', 'Inverse', dagboardUsing(`${NAMESPACE}/fx.convert`, `${NAMESPACE}/fx.invert`));
    expect(await functionIds(w.client, '_private', 'Inverse')).toEqual([PINNED, INVERT_AT_SECOND]);
    expect(await kept(w, SECOND)).toMatchObject({ commit: SECOND, trusted: expect.any(String) });

    // Once no dagboard runs the first commit, a brick takes the newer one, which the last dagboard runs
    await remove(w.client, '_private', 'Pricing');
    await remove(w.client, '_private', 'Hedging');
    await put(w.client, '_private', 'Inverse', dagboardUsing(INVERT_AT_SECOND));
    await put(w.client, '_private', 'Rates', dagboardUsing(`${NAMESPACE}/fx.convert`));
    expect(await functionIds(w.client, '_private', 'Rates')).toEqual([`${NAMESPACE}@${SECOND}/fx.convert`]);
  });

  it("is pinned to the commit the source is at, not to the user's own commit on the library or one they haven't trusted", async () => {
    const w = world();
    await add(w.client);
    const LOCAL = 'c'.repeat(40);
    const local = pinnedKey(NAMESPACE, LOCAL);
    await w.store.save({ type: local.type, id: local.id, object: pinObject({ repo: NAMESPACE, commit: LOCAL, local: true, kept: NOW, trusted: NOW }) });
    await put(w.client, '_private', 'Forked', dagboardUsing(`${NAMESPACE}@${LOCAL}/fx.convert`));
    const untrusted = pinnedKey(NAMESPACE, SECOND);
    await w.store.save({ type: untrusted.type, id: untrusted.id, object: pinObject({ repo: NAMESPACE, commit: SECOND, kept: NOW }) });
    await put(w.client, '_private', 'Waiting', dagboardUsing(`${NAMESPACE}@${SECOND}/fx.convert`));

    await put(w.client, '_private', 'Pricing', dagboardUsing(`${NAMESPACE}/fx.convert`));
    expect(await functionIds(w.client, '_private', 'Pricing')).toEqual([PINNED]);
  });

  it("refuses to run a brick that imports another brick library, and runs one that imports its own and the runtime's", async () => {
    const w = world();
    w.branches.imports = IMPORTS;
    await add(w.client, { kind: 'git', repo: 'https://github.com/Acme/Rates', ref: 'imports' });
    const refused = await errorOf(computed(w.client, `${NAMESPACE}/fx.convert`));
    expect(refused).toMatchObject({
      code: Code.FAILED_PRECONDITION,
      message: `${NAMESPACE}/fx.convert imports workspace.helpers, of the brick library workspace: a git library's brick imports only its own library, rates, and the runtime's packages`,
    });
    // Pinned in a dagboard too, and in an edit of it
    await put(w.client, '_private', 'Pricing', dagboardUsing(`${NAMESPACE}/fx.convert`));
    expect(await errorOf(computed(w.client, `${NAMESPACE}@${IMPORTS}/fx.convert`))).toMatchObject({ code: Code.FAILED_PRECONDITION });
    const edit = w.client.unary('mq.faasd.FunctionService/ComputeCode', {
      runtimeEnvId: { org: '_root', bucket: 'lib', name: 'pyodide' }, functionId: `${NAMESPACE}/fx.convert`, code: 'import workspace\n\n\ndef handle(x):\n    return x\n',
      inputs: vmJson({ x: v.float(1) }),
    });
    expect(await errorOf(edit)).toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(await computed(w.client, `${NAMESPACE}/fx.own`)).toBe(5);
    expect(w.sourceHosts.flatMap((host) => host.requests.filter(({ method }) => method === 'computeTmpFn'))).toHaveLength(1);
  });

  it('runs only once the user trusts its code, and is never written to', async () => {
    const w = world();
    await add(w.client);
    await put(w.client, '_private', 'Pricing', dagboardUsing(`${NAMESPACE}/fx.convert`));
    // As a commit kept from outside the app, which the user hasn't trusted yet, has it
    const key = pinnedKey(NAMESPACE, FIRST);
    const untrusted = { ...(await kept(w)) };
    delete untrusted.trusted;
    await w.store.save({ type: key.type, id: key.id, object: untrusted as never });
    const later = w.again();
    const refused = await errorOf(computed(later, PINNED));
    expect(refused).toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(infoOf(refused)).toMatchObject({ reason: UNTRUSTED_SOURCE, metadata: { source: `${NAMESPACE}@${FIRST}` } });
    // Picking its brick from the source the user added trusts it
    await put(later, '_private', 'Other', dagboardUsing(`${NAMESPACE}/fx.convert`));
    expect(await kept(w)).toHaveProperty('trusted');
    expect(await computed(later, PINNED)).toBe(1);

    const save = later.unary('mq.faasd.FunctionService/SaveTmpFunction', { functionCode: { functionId: PINNED, code: INVERT, runtimeEnvId: { org: '_root', bucket: 'lib', name: 'pyodide' } } });
    expect(await errorOf(save)).toMatchObject({ code: Code.FAILED_PRECONDITION });
  });

  it('is dropped once no dagboard pins it, but for an hour after it was kept', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-26T12:00:00Z'));
    const w = world();
    await add(w.client);
    await put(w.client, '_private', 'Pricing', dagboardUsing(`${NAMESPACE}/fx.convert`));
    await put(w.client, '_private', 'Other', dagboardUsing(`${NAMESPACE}/fx.convert`));
    await remove(w.client, '_private', 'Pricing');
    await remove(w.client, '_private', 'Other');
    expect(await kept(w)).toBeDefined();

    vi.setSystemTime(new Date('2026-10-26T13:30:00Z'));
    await put(w.client, '_private', 'Pricing', dagboardUsing(`${NAMESPACE}/fx.convert`));
    await put(w.client, '_private', 'Plain', dagboardUsing('_root.lib/examples/math.sqrt'));
    // Pricing pins it again
    expect(await kept(w)).toBeDefined();
    await remove(w.client, '_private', 'Pricing');
    expect(await kept(w)).toBeUndefined();
    expect(await errorOf(computed(w.client, PINNED))).toMatchObject({ code: Code.NOT_FOUND });

    // Kept again from the source, still at that commit, when a dagboard that pins it is saved
    await put(w.client, '_private', 'Pricing', dagboardUsing(PINNED));
    expect(await kept(w)).toBeDefined();
    expect(await computed(w.client, PINNED)).toBe(1);
  });

  it("isn't dropped while a source the user added can't be read, since its dagboards may pin it", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-26T12:00:00Z'));
    const w = world();
    await add(w.client);
    w.folders.place('Models', { library: 'models' });
    await add(w.client, { kind: 'folder', folder: handle('Models') });
    await put(w.client, 'models', 'Pricing', dagboardUsing(`${NAMESPACE}/fx.convert`));
    w.folders.places.get('Models')!.gone = true;
    vi.setSystemTime(new Date('2026-10-26T13:30:00Z'));
    const later = w.again();
    await put(later, '_private', 'Plain', dagboardUsing('_root.lib/examples/math.sqrt'));
    expect(await kept(w)).toBeDefined();
  });
});

describe("a dagboard's git libraries whose code the user hasn't trusted", () => {
  const nodes = (...ids: string[]) => ({
    '@type': 'mq.dagboard.Dagboard', dag: { nodes: Object.fromEntries(ids.map((id, i) => [i + 1, fn(id, { x: t.float }, { '': t.float })])) }, tabs: [{ name: 'Main' }],
  });
  const put = (client: Client, objectId: string, object: object) =>
    client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket: { ...bucket, name: '_private' }, objectId, object });
  const needed = async (client: Client, id: string, name = '_private') =>
    ((await client.unary(SOURCES_NEEDED_LIBRARIES, { bucket: name, id })) as NeededLibraries).libraries;
  // A pinned commit is read by its repo's namespace, in lower case, as GitHub reads any case
  const anyCase: (fetch: Fetch) => Fetch = (fetch) => (url, init) => fetch(url.replace('/acme/rates', '/Acme/Rates'), init);

  it('lists each commit it pins that the workspace keeps no trusted code of, with its bricks, until the user trusts it', async () => {
    const w = world(anyCase);
    await put(w.client, 'Pricing', nodes(`${NAMESPACE}@${SECOND}/fx.invert`, `${NAMESPACE}@${SECOND}/fx.convert`, `${NAMESPACE}@${SECOND}/fx.invert`, '_root.lib/examples/math.sqrt'));
    expect(await needed(w.client, 'Pricing')).toEqual([{ repo: NAMESPACE, commit: SECOND, bricks: ['fx.convert', 'fx.invert'], kept: false }]);
    // Its bricks don't run meanwhile, and nothing was read from the repo
    expect(await errorOf(computed(w.client, `${NAMESPACE}@${SECOND}/fx.invert`))).toMatchObject({ code: Code.NOT_FOUND });
    expect(w.asked).toEqual([]);

    await w.client.unary(SOURCES_TRUST_GIT_VERSION, { repo: NAMESPACE, commit: SECOND });
    expect(await needed(w.client, 'Pricing')).toEqual([]);
    expect(await computed(w.client, `${NAMESPACE}@${SECOND}/fx.invert`)).toBe(3);
    // A source's dagboard that pins only its own bricks needs none
    await add(w.client);
    expect(await needed(w.client, 'FX', NAMESPACE)).toEqual([]);
    expect(await errorOf(needed(w.client, 'Missing'))).toMatchObject({ code: Code.NOT_FOUND });
  });

  it('counts the commit a git source the user added is at as trusted, and keeps it, and lists one kept from outside the app as kept', async () => {
    const w = world();
    const pinned = `${NAMESPACE}@${FIRST}/fx.convert`;
    await put(w.client, 'Pricing', nodes(pinned));
    expect(await needed(w.client, 'Pricing')).toEqual([{ repo: NAMESPACE, commit: FIRST, bricks: ['fx.convert'], kept: false }]);
    await add(w.client);
    expect(await needed(w.client, 'Pricing')).toEqual([]);
    const key = pinnedKey(NAMESPACE, FIRST);
    const { object } = await w.store.get(key.type, key.id);
    expect(object).toMatchObject({ repo: NAMESPACE, commit: FIRST, trusted: expect.any(String) });
    expect(await computed(w.client, pinned)).toBe(1);

    // As a bundle's import keeps a commit the user hasn't trusted yet
    const other = world();
    const untrusted = { ...object } as Record<string, unknown>;
    delete untrusted.trusted;
    await other.store.save({ type: key.type, id: key.id, object: untrusted as never });
    await put(other.client, 'Pricing', nodes(pinned));
    expect(await needed(other.client, 'Pricing')).toEqual([{ repo: NAMESPACE, commit: FIRST, bricks: ['fx.convert'], kept: true }]);
  });
});

describe("a bundle of a dagboard that pins a git library's commit", () => {
  const PINNED = `${NAMESPACE}@${FIRST}/fx.convert`;
  const pricing = {
    '@type': 'mq.dagboard.Dagboard', dag: { nodes: { 1: fn(`${NAMESPACE}/fx.convert`, { x: t.float }, { '': t.float }) } }, tabs: [{ name: 'Main' }],
  };
  // A workspace with Pricing, which pins fx.convert at FIRST, and its export of Pricing
  const exported = async () => {
    const w = world();
    await add(w.client);
    await w.client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket: { ...bucket, name: '_private' }, objectId: 'Pricing', object: pricing });
    const tree = ((await w.store.get(GIT_TYPE, `git/commit/${FIRST}`)).object as { tree: string }).tree;
    return { w, tree, bundle: await w.client.unary(EXPORT_BUNDLE, { dagboards: ['Pricing'] }) as Uint8Array };
  };
  const lockOf = (files: Map<string, Uint8Array>) => JSON.parse(decode(files.get('.dagboard/lock.json')!)) as { commits?: object[] };

  it("carries the commit's files, read-only, which another workspace runs offline once the user trusts them", async () => {
    const { w, tree, bundle } = await exported();
    const files = unzip(bundle);
    // The lock gives the library its one commit, which the dagboard's file names its bricks by
    expect(lockOf(files).commits).toEqual([{ repo: NAMESPACE, commit: FIRST, tree, library: 'rates' }]);
    expect(files.has('.dagboard/git/pinned.pack')).toBe(true);
    expect(decode(files.get('dagboards/Pricing.dgb')!)).toContain('"rates/fx.convert"');
    expect(decode(files.get('dagboards/Pricing.dgb')!)).not.toContain(PINNED);
    // Shared as a repo, it carries them too, so a clone runs them without the repo
    const shared = new Map([...unzip(await w.client.unary(EXPORT_BUNDLE, { share: true }) as Uint8Array)].map(([path, bytes]) => [path.slice('workspace/'.length), bytes]));
    expect(lockOf(shared).commits).toEqual([{ repo: NAMESPACE, commit: FIRST, tree, library: 'rates' }]);
    expect(shared.get('.dagboard/git/pinned.pack')).toEqual(files.get('.dagboard/git/pinned.pack'));

    // Another workspace, which never reaches the repo
    const other = world();
    expect(await other.client.unary(PREVIEW_BUNDLE, { bundle })).toMatchObject({ missingBricks: [] });
    const review = await other.client.unary(IMPORT_BUNDLE, { bundle, conflicts: 'replace', untrusted: true }) as { untrusted: { files: object[] } };
    expect(review.untrusted.files).toEqual(expect.arrayContaining([
      { path: `${NAMESPACE}@${FIRST}/rates/fx/convert.py`, kind: 'brick', id: `${NAMESPACE}@${FIRST}`, text: CONVERT },
      { path: `${NAMESPACE}@${FIRST}/rates/old.py`, kind: 'brick', id: `${NAMESPACE}@${FIRST}`, text: OLD },
    ]));
    expect(await other.commits()).toEqual([]);

    await other.client.unary(IMPORT_BUNDLE, { bundle, conflicts: 'replace', source: 'Pricing.zip' });
    expect(await other.commits()).toEqual([FIRST]);
    const key = pinnedKey(NAMESPACE, FIRST);
    expect((await other.store.get(key.type, key.id)).object).toEqual({
      '@type': 'google.protobuf.Struct', repo: NAMESPACE, commit: FIRST, kept: expect.any(String), trusted: expect.any(String),
    });
    expect(await code(other.client, PINNED)).toBe(CONVERT);
    expect(await computed(other.client, PINNED)).toBe(1);
    const ran = other.sourceHosts.at(-1)!.requests.find(({ method }) => method === 'computeTmpFn');
    expect(ran?.method === 'computeTmpFn' && ran.files.map(({ path, bytes }) => [path, decode(bytes)])).toEqual([['fx.csv', 'rate\n1.1\n']]);
    expect(other.asked).toEqual([]);
    // And never written to
    const save = other.client.unary('mq.faasd.FunctionService/SaveTmpFunction', { functionCode: { functionId: PINNED, code: INVERT, runtimeEnvId: { org: '_root', bucket: 'lib', name: 'pyodide' } } });
    expect(await errorOf(save)).toMatchObject({ code: Code.FAILED_PRECONDITION });
  });

  it("refuses a pack that isn't the commit's, and leaves the brick missing from a bundle without one", async () => {
    const { bundle } = await exported();
    const files = unzip(bundle);
    const pack = files.get('.dagboard/git/pinned.pack')!.slice();
    pack[pack.length - 30] ^= 1;
    const other = world();
    const changed = zip(new Map([...files, ['.dagboard/git/pinned.pack', pack]]));
    expect(await errorOf(other.client.unary(IMPORT_BUNDLE, { bundle: changed, conflicts: 'replace', source: 'Pricing.zip' }))).toMatchObject({
      code: Code.INVALID_ARGUMENT, message: expect.stringContaining(".dagboard/git/pinned.pack isn't a pack of git objects the app wrote"),
    });
    expect(await other.commits()).toEqual([]);
    const dagboard = other.client.unary('mq.object_store.SimpleObjectStore/GetObject', { objectRef: { bucket: { ...bucket, name: '_private' }, ref: { objectId: 'Pricing' } } });
    expect(await errorOf(dagboard)).toMatchObject({ code: Code.NOT_FOUND });

    const without = zip(new Map([...files].filter(([path]) => path !== '.dagboard/git/pinned.pack')));
    expect(await other.client.unary(PREVIEW_BUNDLE, { bundle: without })).toMatchObject({ missingBricks: [PINNED] });
  });
});

describe("a workspace kept in a folder, a drive, the account or a repo, whose dagboards pin a git library's commit", () => {
  const PINNED = `${NAMESPACE}@${FIRST}/fx.convert`;
  const FORKS = '.dagboard/git/forks.pack';
  // The pack of every pinned commit that an earlier release kept in the folder
  const LEGACY = '.dagboard/git/pinned.pack';
  const CONTEXT = { metadata: {}, signal: new AbortController().signal };
  const pricing = {
    '@type': 'mq.dagboard.Dagboard', dag: { nodes: { 1: fn(`${NAMESPACE}/fx.convert`, { x: t.float }, { '': t.float }) } }, tabs: [{ name: 'Main' }],
  };
  const dagboards = { org: '_root', name: '_private', objectType: 'mq.dagboard.Dagboard' };

  // Where the workspace is kept: the folder each browser chooses, and its files
  interface Place {
    drives?: Drives;
    /** The repos a browser keeps the workspace in, each browser's own, holding the host's token. */
    repos?: () => Repos;
    use(call: Call): Promise<unknown>;
    files(): Map<string, Uint8Array>;
  }
  type Call = (method: string, body?: unknown, metadata?: Record<string, string>) => Promise<unknown>;

  // The status once the first sync that choosing a place stopped for its review is continued, as the user does in Storage
  const continued = async (call: Call, chosen: Promise<unknown>): Promise<unknown> => {
    const status = await chosen as { review?: { first?: unknown } };
    return status.review?.first === undefined ? status : call(STORAGE_SYNC, { confirm: true });
  };

  // A folder on the device, a git repo too whose history the app keeps, unless it's chosen without
  const onDevice = ({ history = true } = {}): Place & { folder: MemoryFolder } => {
    const folder = new MemoryFolder();
    return { folder, use: (call) => continued(call, call(STORAGE_USE_FOLDER, { folder, history })), files: () => folder.files() };
  };
  const inDrive = (): Place => {
    const drive = new FakeDrive('google-drive');
    return {
      drives: new Drives({ fetch: drive.fetch }),
      use: async (call) => {
        await call(STORAGE_DRIVE_TOKEN, { drive: 'google-drive', token: drive.token });
        return continued(call, call(STORAGE_USE_DRIVE, { drive: 'google-drive', name: 'workspace' }));
      },
      files: () => new FakeDriveFolder(drive, drive.child(drive.appFolder().id, 'workspace')!.id).files(),
    };
  };
  const inAccount = (): Place => {
    const storage = new FakeAccountStorage();
    return {
      drives: new Drives({ fetch: storage.fetch, account: storage.service }),
      use: async (call) => {
        await call(STORAGE_DRIVE_TOKEN, { drive: 'dagboard', token: storage.token });
        return continued(call, call(STORAGE_USE_DRIVE, { drive: 'dagboard', name: 'workspace' }));
      },
      files: () => new FakeAccountFolder(storage, storage.children('root')[0]!.id).files(),
    };
  };
  // A branch of a repo on GitHub or GitLab, which the library's commits aren't in
  const inRepo = (host: FakeGitHub = new FakeGitHub()) => (): Place & { host: FakeGitHub; repo: StorageRepo } => {
    const repo = host.repo('ada/dagboards');
    return { host, repo, repos: () => host.repos(), use: (call) => continued(call, call(STORAGE_USE_REPO, repo)), files: () => host.files(repo) };
  };

  // A browser of its own, whose workspace can be kept in `place`, with the git driver over the fake
  // GitHub, or over a host it can't reach, which records what it's asked all the same
  const browser = (place: Place, { online = true, wrap = (fetch: Fetch) => fetch } = {}) => {
    const { fetch, asked } = github({ main: FIRST });
    const unreachable: Fetch = async (url) => {
      asked.push(url);
      throw new TypeError('Failed to fetch');
    };
    const git = new GitSources({
      git: { fetch: wrap(online ? fetch : unreachable), roots: ROOTS }, library, now: () => new Date(NOW),
      hosts: () => ({ hosts: new Map([['_root.lib/pyodide', fakeHost()]]), close: () => {} }),
    });
    const router = createRouter({
      hosts: new Map([['_root.lib/pyodide', fakeHost()]]), library, sourceDrivers: [git],
      folder: {
        indexedDB: new IDBFactory(), device: new MemoryDeviceStore(), exclusive: new Lock().run, timers: new ManualTimers(), observe: null,
        onError: () => {}, ...(place.drives !== undefined && { drives: place.drives }), ...(place.repos !== undefined && { repos: place.repos() }),
      },
    });
    const call: Call = (method, body = {}, metadata = {}) => router.unary(method, body, { ...CONTEXT, metadata });
    // The test's helpers call the router as backend-worker's client does
    return { call, asked, client: { unary: (method: string, body: unknown, options?: { metadata?: Record<string, string> }) => call(method, body, options?.metadata) } as unknown as Client };
  };

  // The first browser's workspace, with Pricing, which pins fx.convert at FIRST, kept in `place`
  const pinnedIn = async (place: Place) => {
    const first = browser(place);
    await add(first.client);
    await first.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId: 'Pricing', object: pricing });
    await place.use(first.call);
    return first;
  };
  const lockOf = (files: Map<string, Uint8Array>) => JSON.parse(decode(files.get('.dagboard/lock.json')!)) as { commits?: { tree?: string; local?: true }[] };

  // The functionId of Pricing's brick, as a browser has it
  const pinnedBy = async (call: Call) => {
    const { object } = await call('mq.object_store.SimpleObjectStore/GetObject', { objectRef: { bucket: dagboards, ref: { objectId: 'Pricing' } } }) as {
      object: { dag: { nodes: Record<string, { function: { functionId: string } }> } };
    };
    return object.dag.nodes[1]!.function.functionId;
  };
  const gitPaths = (files: Map<string, Uint8Array>) => [...files.keys()].filter((path) => path.startsWith('.dagboard/git/'));
  // A fetch that reaches the host while `online.now`, and fails as an unreachable host does otherwise
  const switchable = () => {
    const online = { now: true };
    const wrap = (fetch: Fetch): Fetch => async (url, init) => {
      if (online.now) {
        return fetch(url, init);
      }
      throw new TypeError('Failed to fetch');
    };
    return { online, wrap };
  };

  // The first browser's fork of fx.convert, which Pricing uses, synced
  const forked = async (first: Awaited<ReturnType<typeof pinnedIn>>) => {
    const made = await first.client.unary(SOURCES_COMMIT_GIT_BRICK, { dagboard: 'Pricing', brick: PINNED, code: FORKED }) as CommitGitBrickResponse;
    await first.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId: 'Pricing', object: { ...pricing, dag: { nodes: { 1: fn(made.brick, { x: t.float }, { '': t.float }) } } } });
    await first.call(STORAGE_SYNC);
    return made;
  };
  // What a second browser that can't reach the library's repo has of the fork
  const keptBy = async (place: Place, made: CommitGitBrickResponse) => {
    const second = browser(place, { online: false });
    await expect(place.use(second.call)).resolves.toMatchObject({ location: 'folder', skipped: 0 });
    expect(await pinnedBy(second.call)).toBe(made.brick);
    expect(await code(second.client, made.brick)).toBe(FORKED);
    expect(await computed(second.client, made.brick)).toBe(5);
    expect(second.asked).toEqual([]);
    // On its local branch, as the first browser made it
    expect(await second.client.unary(SOURCES_PUBLISH_GIT_BRANCH, { brick: made.brick, to: FORK, dryRun: true })).toMatchObject({
      branch: 'rates-pricing', base: FIRST, commits: ['Change fx.convert'],
    });
    return second;
  };

  it.each([
    ['a folder on the device', onDevice], ['Google Drive', inDrive], ['the account', inAccount], ['a GitHub repo', inRepo()], ['a GitLab repo', inRepo(new FakeGitLab())],
  ] as const)(
    "keeps only the lock's pin of a repo's commit in %s, so a second browser fetches its code from the repo",
    async (_, where) => {
      const place = where();
      await pinnedIn(place);
      const files = place.files();
      expect(lockOf(files).commits).toEqual([{ repo: NAMESPACE, commit: FIRST, library: 'rates' }]);
      expect(decode(files.get('dagboards/Pricing.dgb')!)).toContain('"rates/fx.convert"');
      expect(gitPaths(files)).toEqual([]);

      const second = browser(place);
      await expect(place.use(second.call)).resolves.toMatchObject({ location: 'folder', skipped: 0 });
      expect(await pinnedBy(second.call)).toBe(PINNED);
      expect(await code(second.client, PINNED)).toBe(CONVERT);
      expect(await computed(second.client, PINNED)).toBe(1);
      expect(second.asked.length).toBeGreaterThan(0);
      // Its sync writes the same lock back, and no library's code
      await second.call(STORAGE_SYNC);
      expect(place.files().get('.dagboard/lock.json')).toEqual(files.get('.dagboard/lock.json'));
      expect(gitPaths(place.files())).toEqual([]);
    },
  );

  it("names a repo's commit it can't fetch, and runs it once the repo is reachable again", async () => {
    const place = onDevice();
    await pinnedIn(place);
    const { online, wrap } = switchable();
    online.now = false;
    const second = browser(place, { wrap });
    await expect(place.use(second.call)).resolves.toMatchObject({ location: 'folder', skipped: 0 });
    expect(await pinnedBy(second.call)).toBe(PINNED);
    const refused = await errorOf(computed(second.client, PINNED));
    expect(refused).toMatchObject({ code: Code.UNAVAILABLE, message: expect.stringContaining(`${NAMESPACE}@${FIRST}`) });
    // The lock keeps the pin it couldn't open
    await second.call(STORAGE_SYNC);
    expect(lockOf(place.files()).commits).toEqual([expect.objectContaining({ repo: NAMESPACE, commit: FIRST })]);

    online.now = true;
    expect(await computed(second.client, PINNED)).toBe(1);
  });

  it('reads the pack of every commit an earlier release kept in the folder once, so the dagboard runs offline, and removes it', async () => {
    const place = onDevice();
    const first = await pinnedIn(place);
    // The folder as that release left it: the pack an export carries, and the lock with each commit's tree
    const exported = unzip(await first.call(EXPORT_BUNDLE, {}) as Uint8Array);
    const exportedLock = JSON.parse(decode(exported.get('.dagboard/lock.json')!)) as { commits: { tree: string }[] };
    expect(exportedLock.commits).toEqual([expect.objectContaining({ commit: FIRST, tree: expect.stringMatching(/^[0-9a-f]{40}$/) })]);
    place.folder.put(LEGACY, exported.get(LEGACY)!);
    place.folder.edit('.dagboard/lock.json', (lock) => {
      (lock.commits as { tree?: string }[])[0]!.tree = exportedLock.commits[0]!.tree;
    });

    const second = browser(place, { online: false });
    await expect(place.use(second.call)).resolves.toMatchObject({ location: 'folder', skipped: 0 });
    expect(await code(second.client, PINNED)).toBe(CONVERT);
    expect(await computed(second.client, PINNED)).toBe(1);
    expect(second.asked).toEqual([]);
    expect(gitPaths(place.files())).toEqual([]);
    expect(lockOf(place.files()).commits).toEqual([{ repo: NAMESPACE, commit: FIRST, library: 'rates' }]);
  });

  it("downloads the workspace with the commits its lock pins as a pack, so unzipped into a folder that a browser chooses as its storage, it runs offline", async () => {
    const place = onDevice();
    await pinnedIn(place);
    // A second browser that keeps the workspace in the same folder, which fetched the commit from its repo
    const second = browser(place);
    await place.use(second.call);
    const download = unzip(await second.call(EXPORT_BUNDLE, {}) as Uint8Array);
    expect(lockOf(download).commits).toEqual([{ repo: NAMESPACE, commit: FIRST, tree: expect.stringMatching(/^[0-9a-f]{40}$/), library: 'rates' }]);
    expect(gitPaths(download)).toEqual([LEGACY]);
    expect(decode(download.get('dagboards/Pricing.dgb')!)).toContain('"rates/fx.convert"');

    // Unzipped into a folder, which a browser that can't reach the repo chooses as its storage
    const unzipped = onDevice();
    for (const [path, bytes] of download) {
      unzipped.folder.put(path, bytes);
    }
    const third = browser(unzipped, { online: false });
    await expect(unzipped.use(third.call)).resolves.toMatchObject({ location: 'folder', skipped: 0 });
    expect(await code(third.client, PINNED)).toBe(CONVERT);
    expect(await computed(third.client, PINNED)).toBe(1);
    expect(third.asked).toEqual([]);
    // The folder then keeps the lock's pin alone, as any folder does
    expect(gitPaths(unzipped.files())).toEqual([]);
    expect(lockOf(unzipped.files()).commits).toEqual([{ repo: NAMESPACE, commit: FIRST, library: 'rates' }]);
  });

  it("refuses a fork whose objects fail their SHA-1 check, and the next sync of a browser that keeps it writes them again", async () => {
    // A folder without a git repo, which keeps the forks in its pack
    const place = onDevice({ history: false });
    const first = await pinnedIn(place);
    const made = await first.client.unary(SOURCES_COMMIT_GIT_BRICK, { dagboard: 'Pricing', brick: PINNED, code: FORKED }) as CommitGitBrickResponse;
    await first.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId: 'Pricing', object: { ...pricing, dag: { nodes: { 1: fn(made.brick, { x: t.float }, { '': t.float }) } } } });
    await first.call(STORAGE_SYNC);
    // The pack, well formed, with the fork's file changed, so it's no longer the blob its tree names
    const objects = await readPack(place.files().get(FORKS)!, FORKS);
    const changed = objects.map((object) => (object.type === 'blob' && decode(object.bytes) === FORKED ? { ...object, bytes: encode(CONVERT_2) } : object));
    expect(changed).not.toEqual(objects);
    place.folder.put(FORKS, await writePack(changed));

    const second = browser(place, { online: false });
    await expect(place.use(second.call)).resolves.toMatchObject({ location: 'folder', skipped: 1 });
    expect(await errorOf(computed(second.client, made.brick))).toMatchObject({ code: Code.NOT_FOUND });
    // The pack then carries what that browser keeps, which is nothing
    expect(gitPaths(place.files())).toEqual([]);
    expect(lockOf(place.files()).commits).toEqual([{ repo: NAMESPACE, commit: made.commit, library: 'rates' }]);

    await first.call(STORAGE_SYNC);
    expect(gitPaths(place.files())).toEqual([FORKS]);
    expect(lockOf(place.files()).commits).toEqual([expect.objectContaining({ commit: made.commit, tree: expect.any(String), local: true })]);
  });

  it.each([['a folder on the device', onDevice], ['a GitHub repo', inRepo()]] as const)(
    "carries the user's own commit on a local branch too, in %s, which the second browser keeps as local",
    async (_, where) => {
      const place = where();
      const first = await pinnedIn(place);
      const made = await first.client.unary(SOURCES_COMMIT_GIT_BRICK, { dagboard: 'Pricing', brick: PINNED, code: FORKED }) as CommitGitBrickResponse;
      const forked = { ...pricing, dag: { nodes: { 1: fn(made.brick, { x: t.float }, { '': t.float }) } } };
      await first.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId: 'Pricing', object: forked });
      await first.call(STORAGE_SYNC);
      expect(lockOf(place.files()).commits).toEqual([{
        repo: NAMESPACE, commit: made.commit, tree: expect.any(String), local: true, branch: 'rates-pricing', base: { commit: FIRST, tree: expect.any(String) }, library: 'rates',
      }]);
      // Each keeps it as a ref beside its branch instead: the folder in its own git's
      expect(gitPaths(place.files())).toEqual([]);

      const second = browser(place, { online: false });
      await expect(place.use(second.call)).resolves.toMatchObject({ location: 'folder', skipped: 0 });
      expect(await code(second.client, made.brick)).toBe(FORKED);
      expect(await computed(second.client, made.brick)).toBe(5);
      expect(second.asked).toEqual([]);
      // Its pin is local, as the lock it derives again says
      await second.call(STORAGE_SYNC);
      expect(lockOf(place.files()).commits).toEqual([{
        repo: NAMESPACE, commit: made.commit, tree: expect.any(String), local: true, branch: 'rates-pricing', base: { commit: FIRST, tree: expect.any(String) }, library: 'rates',
      }]);
    },
  );

  it.each([['a folder on the device', onDevice], ['a GitHub repo', inRepo()]] as const)(
    "names a library's brick by its commit once a dagboard moves to another, in %s, and a second browser in step follows",
    async (_, where) => {
      const place = where();
      const first = await pinnedIn(place);
      const second = browser(place);
      await place.use(second.call);
      expect(await pinnedBy(second.call)).toBe(PINNED);

      // The folder's file still names the library's brick by the commit the folder's lock gave the
      // library, so the moved dagboard's names its new commit, and the lock then gives the library that one
      const made = await first.client.unary(SOURCES_COMMIT_GIT_BRICK, { dagboard: 'Pricing', brick: PINNED, code: FORKED }) as CommitGitBrickResponse;
      await first.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId: 'Pricing', object: { ...pricing, dag: { nodes: { 1: fn(made.brick, { x: t.float }, { '': t.float }) } } } });
      await first.call(STORAGE_SYNC);
      expect(decode(place.files().get('dagboards/Pricing.dgb')!)).toContain(`"${made.brick}"`);
      expect(lockOf(place.files()).commits).toEqual([expect.objectContaining({ commit: made.commit, library: 'rates' })]);

      // The fork comes from the folder's pack, which no host has
      const asked = second.asked.length;
      await second.call(STORAGE_SYNC);
      expect(await pinnedBy(second.call)).toBe(made.brick);
      expect(await computed(second.client, made.brick)).toBe(5);
      expect(second.asked.slice(asked).filter((url) => url.includes(made.commit))).toEqual([]);
    },
  );

  it("reads a dagboard's file that names a library's brick by its commit, and names it by the library once the dagboard is saved", async () => {
    const place = onDevice();
    const first = await pinnedIn(place);
    await first.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId: 'Again', object: pricing });
    await first.call(STORAGE_SYNC);
    // As an earlier release wrote them
    for (const path of ['dagboards/Pricing.dgb', 'dagboards/Again.dgb']) {
      place.folder.put(path, decode(place.files().get(path)!).replace('"rates/fx.convert"', `"${PINNED}"`));
    }
    place.folder.edit('.dagboard/lock.json', (lock) => {
      delete (lock.commits as { library?: string }[])[0]!.library;
    });

    const second = browser(place);
    await expect(place.use(second.call)).resolves.toMatchObject({ location: 'folder', skipped: 0 });
    expect(await pinnedBy(second.call)).toBe(PINNED);
    expect(decode(place.files().get('dagboards/Pricing.dgb')!)).toContain(`"${PINNED}"`);
    expect(lockOf(place.files()).commits).toEqual([expect.objectContaining({ commit: FIRST, library: 'rates' })]);
    const titled = { ...pricing, dag: { nodes: { 1: fn(PINNED, { x: t.float }, { '': t.float }) } }, tabs: [{ name: 'Rates' }] };
    await second.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId: 'Pricing', object: titled });
    await second.call(STORAGE_SYNC);
    expect(decode(place.files().get('dagboards/Pricing.dgb')!)).toContain('"rates/fx.convert"');
    expect(decode(place.files().get('dagboards/Again.dgb')!)).toContain(`"${PINNED}"`);
    expect(await pinnedBy(first.call)).toBe(PINNED);
    await first.call(STORAGE_SYNC);
    expect(await pinnedBy(first.call)).toBe(PINNED);
  });

  it("reads a folder's dagboards again when only its lock gives a library another commit, as a hand edit or a checkout leaves it", async () => {
    const place = onDevice();
    await pinnedIn(place);
    const second = browser(place, { online: false });
    await place.use(second.call);
    expect(decode(place.files().get('dagboards/Pricing.dgb')!)).toContain('"rates/fx.convert"');
    place.folder.edit('.dagboard/lock.json', (lock) => {
      const [pin] = lock.commits as { commit: string; tree?: string }[];
      pin!.commit = SECOND;
      delete pin!.tree;
    });

    await second.call(STORAGE_SYNC);
    expect(await pinnedBy(second.call)).toBe(`${NAMESPACE}@${SECOND}/fx.convert`);
  });

  it("lets a second browser publish the user's commits, as the first made them, which the folder carries back to the repo's", async () => {
    const place = onDevice();
    const first = await pinnedIn(place);
    const made = await first.client.unary(SOURCES_COMMIT_GIT_BRICK, { dagboard: 'Pricing', brick: PINNED, code: FORKED }) as CommitGitBrickResponse;
    const again = await first.client.unary(SOURCES_COMMIT_GIT_BRICK, {
      dagboard: 'Pricing', brick: made.brick, code: FORKED.replace('* 3', '* 4'), message: 'Four times',
    }) as CommitGitBrickResponse;
    const forked = { ...pricing, dag: { nodes: { 1: fn(again.brick, { x: t.float }, { '': t.float }) } } };
    await first.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId: 'Pricing', object: forked });
    await first.call(STORAGE_SYNC);

    const ada = fork([FIRST]);
    const second = browser(place, { online: false, wrap: ada.wrap });
    await expect(place.use(second.call)).resolves.toMatchObject({ location: 'folder', skipped: 0 });
    const published = await second.client.unary(SOURCES_PUBLISH_GIT_BRANCH, { brick: again.brick, to: FORK }, { metadata: { [HOST_TOKEN_METADATA]: TOKEN } });
    expect(published).toEqual({
      branch: 'rates-pricing', base: FIRST, commits: ['Change fx.convert', 'Four times'], brick: `${FORK_NAMESPACE}@${again.commit}/fx.convert`, commit: again.commit,
    });
    expect(ada.refs).toEqual({ 'rates-pricing': again.commit });
    expect(second.asked).toEqual([]);
  });

  it("removes a fork's objects from the folder once no dagboard pins it", async () => {
    const place = onDevice({ history: false });
    const first = await pinnedIn(place);
    const made = await first.client.unary(SOURCES_COMMIT_GIT_BRICK, { dagboard: 'Pricing', brick: PINNED, code: FORKED }) as CommitGitBrickResponse;
    await first.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId: 'Pricing', object: { ...pricing, dag: { nodes: { 1: fn(made.brick, { x: t.float }, { '': t.float }) } } } });
    await first.call(STORAGE_SYNC);
    expect(place.folder.paths()).toContain(FORKS);
    // Written once, while it carries the same
    place.folder.take();
    await first.call(STORAGE_SYNC);
    expect(place.folder.take()).toEqual([]);
    // Back on the repo's commit, the folder keeps no library's code
    await first.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId: 'Pricing', object: pricing });
    await first.call(STORAGE_SYNC);
    expect(place.folder.paths().filter((path) => path.startsWith('.dagboard/git'))).toEqual([]);
    expect(lockOf(place.files()).commits).toEqual([{ repo: NAMESPACE, commit: FIRST, library: 'rates' }]);
    // An empty workspace never empties its folder, so it keeps a dagboard
    const plain = { ...pricing, dag: { nodes: { 1: fn('_root.lib/examples/math.sqrt', { x: t.float }, { '': t.float }) } } };
    await first.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId: 'Plain', object: plain });
    await first.call('mq.object_store.SimpleObjectStore/DeleteObject', { bucket: dagboards, ref: { objectId: 'Pricing' } });
    await first.call(STORAGE_SYNC);
    expect(lockOf(place.files()).commits).toBeUndefined();
  });

  describe('kept in a repo on a git server', () => {
    const FORK_REF = 'refs/dagboard/forks/main/rates-pricing';
    const servers: FakeGitServer[] = [];
    afterEach(() => servers.splice(0).forEach((server) => server.close()));

    // An empty repo on a git server by its URL, which the library's commits aren't in
    const onServer = (): Place & { server: FakeGitServer; repo: StorageRepo } => {
      const server = new FakeGitServer({ clock: () => Date.parse(NOW) });
      servers.push(server);
      const repo = server.repo('ada/dagboards');
      return {
        server, repo, repos: () => server.repos(), use: (call) => continued(call, call(STORAGE_USE_REPO, repo)),
        files: () => (server.head(repo) === undefined ? new Map() : server.files(repo)),
      };
    };

    it("keeps a fork as a ref of the workspace's repo, with the library's history copied, and a second browser keeps it from there", async () => {
      const place = onServer();
      const made = await forked(await pinnedIn(place));
      expect(lockOf(place.files()).commits).toEqual([{
        repo: NAMESPACE, commit: made.commit, tree: expect.any(String), local: true, branch: 'rates-pricing', base: { commit: FIRST, tree: expect.any(String) }, library: 'rates',
      }]);
      expect(gitPaths(place.files())).toEqual([]);
      const refs = place.server.refs(place.repo, 'refs/dagboard/');
      expect(Object.keys(refs)).toEqual([FORK_REF]);
      const { server, repo } = place;
      expect(server.rev(repo, 'show', `${FORK_REF}:rates/fx/convert.py`)).toBe(FORKED.trimEnd());
      expect(server.rev(repo, 'log', '--format=%s', FORK_REF).split('\n')).toEqual(['Change fx.convert', `${NAMESPACE} at ${FIRST}`]);
      expect(server.fsck(repo)).toBe('');
      // Each copy names the commit it copies, with its whole tree, the files the browser doesn't keep too
      const copied = JSON.parse(server.rev(repo, 'show', `${FORK_REF}:.dagboard-fork.json`)) as { commit: string; tree: string[][] };
      expect(copied.commit).toBe(made.commit);
      expect(copied.tree.map(([path]) => path)).toContain('README.md');
      expect(server.rev(repo, 'ls-tree', '-r', '--name-only', FORK_REF).split('\n')).not.toContain('README.md');

      const second = await keptBy(place, made);
      // Its sync writes the same copy, so the ref stays where it is
      await second.call(STORAGE_SYNC);
      expect(server.refs(repo, 'refs/dagboard/')).toEqual(refs);
      expect(gitPaths(place.files())).toEqual([]);
    });

    it('removes the ref once no dagboard pins the fork', async () => {
      const place = onServer();
      const first = await pinnedIn(place);
      await forked(first);
      expect(Object.keys(place.server.refs(place.repo, 'refs/dagboard/'))).toEqual([FORK_REF]);
      await first.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId: 'Pricing', object: pricing });
      await first.call(STORAGE_SYNC);
      expect(place.server.refs(place.repo, 'refs/dagboard/')).toEqual({});
      expect(lockOf(place.files()).commits).toEqual([{ repo: NAMESPACE, commit: FIRST, library: 'rates' }]);
    });

    it("keeps a fork as a ref at an empty repo's first sync", async () => {
      const place = onServer();
      const first = browser(place);
      await add(first.client);
      await first.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId: 'Pricing', object: pricing });
      const made = await first.client.unary(SOURCES_COMMIT_GIT_BRICK, { dagboard: 'Pricing', brick: PINNED, code: FORKED }) as CommitGitBrickResponse;
      await first.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId: 'Pricing', object: { ...pricing, dag: { nodes: { 1: fn(made.brick, { x: t.float }, { '': t.float }) } } } });
      expect(place.server.head(place.repo)).toBeUndefined();
      await place.use(first.call);
      expect(gitPaths(place.files())).toEqual([]);
      expect(Object.keys(place.server.refs(place.repo, 'refs/dagboard/'))).toEqual([FORK_REF]);
      expect(place.server.fsck(place.repo)).toBe('');
      await keptBy(place, made);
    });

    it("reads a fork from the forks.pack an earlier release kept in the branch, and moves it to a ref", async () => {
      // The workspace as that release kept it: the folder's files, the pack among them
      const folder = onDevice({ history: false });
      const made = await forked(await pinnedIn(folder));
      expect(gitPaths(folder.files())).toEqual([FORKS]);
      const place = onServer();
      place.server.commit(place.repo, 'Kept by an earlier release', Object.fromEntries([...folder.files()].filter(([path]) => !path.startsWith('.git/'))));
      expect(gitPaths(place.files())).toEqual([FORKS]);

      await keptBy(place, made);
      expect(gitPaths(place.files())).toEqual([]);
      expect(Object.keys(place.server.refs(place.repo, 'refs/dagboard/'))).toEqual([FORK_REF]);
      // And a browser that starts from the ref keeps it too
      await keptBy(place, made);
    });

    it("leaves a ref it can't read for the browser that keeps the fork, whose next sync writes it again", async () => {
      const place = onServer();
      const first = await pinnedIn(place);
      const made = await forked(first);
      const { server, repo } = place;
      const copy = server.refs(repo, 'refs/dagboard/')[FORK_REF]!;
      // The ref moved elsewhere, to a commit that isn't a copy of the fork
      const elsewhere = server.head(repo)!;
      server.rev(repo, 'update-ref', FORK_REF, elsewhere);

      const second = browser(place, { online: false });
      await expect(place.use(second.call)).resolves.toMatchObject({ location: 'folder', skipped: 1 });
      expect(await errorOf(computed(second.client, made.brick))).toMatchObject({ code: Code.NOT_FOUND });
      expect(server.refs(repo, 'refs/dagboard/')).toEqual({ [FORK_REF]: elsewhere });

      await first.call(STORAGE_SYNC);
      expect(server.refs(repo, 'refs/dagboard/')).toEqual({ [FORK_REF]: copy });
      await keptBy(place, made);
    });

    it('keeps a fork in forks.pack where the server refuses its ref', async () => {
      const place = onServer();
      place.server.refuse(place.repo, 'refs/dagboard/');
      const made = await forked(await pinnedIn(place));
      expect(place.server.refs(place.repo, 'refs/dagboard/')).toEqual({});
      expect(gitPaths(place.files())).toEqual([FORKS]);
      await keptBy(place, made);
    });
  });

  // A folder on the device whose git the app keeps keeps each fork as a ref of that git, with its
  // copies as loose objects, which the git command line reads as its own
  describe('kept in a folder on the device with a git repo', () => {
    const FORK_REF = 'refs/dagboard/forks/main/rates-pricing';
    const roots: string[] = [];
    afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

    // A browser's handle on the folder on disk at `tree`, a git repo too whose history the app keeps, unless it's chosen without
    const onDiskAt = (tree: string, { history = true } = {}): Place => ({
      use: (call) => continued(call, call(STORAGE_USE_FOLDER, { folder: diskFolder(tree), history })),
      files: () => new Map(),
    });
    // A new folder on disk, which each browser opens a handle of its own on
    const onDisk = ({ history = true } = {}): Place & { tree: string } => {
      const tree = mkdtempSync(join(tmpdir(), 'mq-forks-'));
      roots.push(tree);
      const files = () => {
        const all = new Map<string, Uint8Array>();
        const walk = (dir: string, prefix: string) => {
          for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (entry.isDirectory()) {
              walk(join(dir, entry.name), `${prefix}${entry.name}/`);
            } else {
              all.set(`${prefix}${entry.name}`, new Uint8Array(readFileSync(join(dir, entry.name))));
            }
          }
        };
        walk(tree, '');
        return all;
      };
      return { ...onDiskAt(tree, { history }), tree, files };
    };
    const forkRefsOf = (tree: string) => Object.fromEntries(
      git(tree, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/dagboard/').split('\n').filter(Boolean).map((line) => line.split(' ')),
    ) as Record<string, string>;

    it("keeps a fork as a ref of the folder's git, with the library's history copied, and a second browser keeps it from there", async () => {
      const place = onDisk();
      const { tree } = place;
      const made = await forked(await pinnedIn(place));
      expect(lockOf(place.files()).commits).toEqual([{
        repo: NAMESPACE, commit: made.commit, tree: expect.any(String), local: true, branch: 'rates-pricing', base: { commit: FIRST, tree: expect.any(String) }, library: 'rates',
      }]);
      expect(gitPaths(place.files())).toEqual([]);
      // A loose ref, which git lists, and the copies as loose objects, which git finds sound
      const refs = forkRefsOf(tree);
      expect(Object.keys(refs)).toEqual([FORK_REF]);
      expect(readFileSync(join(tree, '.git', FORK_REF), 'utf8')).toBe(`${refs[FORK_REF]}\n`);
      expect(existsSync(join(tree, '.git', 'objects', refs[FORK_REF]!.slice(0, 2), refs[FORK_REF]!.slice(2)))).toBe(true);
      expect(git(tree, 'show', `${FORK_REF}:rates/fx/convert.py`)).toBe(FORKED);
      expect(git(tree, 'log', '--format=%s', FORK_REF).trim().split('\n')).toEqual(['Change fx.convert', `${NAMESPACE} at ${FIRST}`]);
      git(tree, 'fsck', '--strict', '--no-dangling');
      // Each copy names the commit it copies, with its whole tree, the files the browser doesn't keep too
      const copied = JSON.parse(git(tree, 'show', `${FORK_REF}:.dagboard-fork.json`)) as { commit: string; tree: string[][] };
      expect(copied.commit).toBe(made.commit);
      expect(copied.tree.map(([path]) => path)).toContain('README.md');
      expect(git(tree, 'ls-tree', '-r', '--name-only', FORK_REF).split('\n')).not.toContain('README.md');
      // The folder's own history is as it was: the branch, and the folder's files committed
      expect(git(tree, 'branch', '--show-current').trim()).toBe('main');
      expect(git(tree, 'status', '--porcelain', '--untracked-files=all')).toBe('');

      const second = await keptBy(place, made);
      // Its sync writes the same copy, so the ref stays where it is
      await second.call(STORAGE_SYNC);
      expect(forkRefsOf(tree)).toEqual(refs);
      expect(gitPaths(place.files())).toEqual([]);
      // And so does a browser that doesn't keep the folder's history, which reads and writes the forks in the app's git all the same
      const third = await keptBy(onDiskAt(tree, { history: false }), made);
      await third.call(STORAGE_SYNC);
      expect(forkRefsOf(tree)).toEqual(refs);
      expect(gitPaths(place.files())).toEqual([]);
    });

    it('removes the ref once no dagboard pins the fork, from packed-refs too once git packed it', async () => {
      const place = onDisk();
      const { tree } = place;
      const first = await pinnedIn(place);
      const made = await forked(first);
      // git packs the refs and the objects, as `git gc` does, and a browser reads them from there
      git(tree, 'gc', '--quiet');
      expect(existsSync(join(tree, '.git', FORK_REF))).toBe(false);
      expect(git(tree, 'count-objects', '-v')).toMatch(/^count: 0$/m);
      await keptBy(place, made);

      await first.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId: 'Pricing', object: pricing });
      await first.call(STORAGE_SYNC);
      expect(forkRefsOf(tree)).toEqual({});
      expect(readFileSync(join(tree, '.git', 'packed-refs'), 'utf8')).not.toContain('refs/dagboard/');
      expect(existsSync(join(tree, '.git', 'refs', 'dagboard'))).toBe(false);
      expect(lockOf(place.files()).commits).toEqual([{ repo: NAMESPACE, commit: FIRST, library: 'rates' }]);
      git(tree, 'fsck', '--strict');
    });

    it('reads a fork from the forks.pack an earlier release kept in the folder, and moves it to a ref', async () => {
      // The workspace as that release kept it: the folder's files, the pack among them, and the folder's own git
      const place = onDisk({ history: false });
      const made = await forked(await pinnedIn(place));
      expect(gitPaths(place.files())).toEqual([FORKS]);
      expect(existsSync(join(place.tree, '.git'))).toBe(false);
      const kept = onDiskAt(place.tree);

      await keptBy(kept, made);
      expect(gitPaths(place.files())).toEqual([]);
      expect(Object.keys(forkRefsOf(place.tree))).toEqual([FORK_REF]);
      git(place.tree, 'fsck', '--strict', '--no-dangling');
      // And a browser that starts from the ref keeps it too
      await keptBy(kept, made);
    });

    it("leaves a ref it can't read for the browser that keeps the fork, whose next sync writes it again", async () => {
      const place = onDisk();
      const { tree } = place;
      const first = await pinnedIn(place);
      const made = await forked(first);
      const copy = forkRefsOf(tree)[FORK_REF]!;
      // The ref moved elsewhere, to a commit that isn't a copy of the fork
      const elsewhere = git(tree, 'rev-parse', 'HEAD').trim();
      git(tree, 'update-ref', FORK_REF, elsewhere);

      const second = browser(place, { online: false });
      await expect(place.use(second.call)).resolves.toMatchObject({ location: 'folder', skipped: 1 });
      expect(await errorOf(computed(second.client, made.brick))).toMatchObject({ code: Code.NOT_FOUND });
      expect(forkRefsOf(tree)).toEqual({ [FORK_REF]: elsewhere });

      await first.call(STORAGE_SYNC);
      expect(forkRefsOf(tree)).toEqual({ [FORK_REF]: copy });
      await keptBy(place, made);
    });

    it("keeps a fork in forks.pack in a folder without a git repo, and in one whose git is the user's own, which it leaves alone", async () => {
      const place = onDisk({ history: false });
      const made = await forked(await pinnedIn(place));
      expect(gitPaths(place.files())).toEqual([FORKS]);
      expect(existsSync(join(place.tree, '.git'))).toBe(false);
      await keptBy(place, made);

      // The user's own repo, with a config and no marker of the app's
      const own = onDisk();
      git(own.tree, 'init', '--quiet');
      const ownMade = await forked(await pinnedIn(own));
      expect(gitPaths(own.files())).toEqual([FORKS]);
      expect(forkRefsOf(own.tree)).toEqual({});
      expect(existsSync(join(own.tree, '.git', 'dagboard'))).toBe(false);
      await keptBy(own, ownMade);
    });

  });

  // A drive's folder and the account's keep each fork as a ref of a `.git` the app writes there
  // with packs alone: the copies in one pack and its index, and the refs in packed-refs
  describe.each([
    { name: 'Google Drive', provider: 'google-drive' }, { name: 'OneDrive', provider: 'onedrive' }, { name: 'Dropbox', provider: 'dropbox' },
    { name: 'the account', provider: 'dagboard' },
  ] as const)('kept in $name', ({ provider }) => {
    const FORK_REF = 'refs/dagboard/forks/main/rates-pricing';
    const roots: string[] = [];
    afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

    // The workspace's folder in the drive, which the first browser makes, with what a test reads and writes of it
    const inThisDrive = (): Place & { folder: () => FakeDriveFolder | FakeAccountFolder; storage?: FakeAccountStorage } => {
      if (provider === 'dagboard') {
        const storage = new FakeAccountStorage();
        const folder = () => new FakeAccountFolder(storage, storage.children('root')[0]!.id);
        return {
          storage, folder, drives: new Drives({ fetch: storage.fetch, account: storage.service }), files: () => folder().files(),
          use: async (call) => {
            await call(STORAGE_DRIVE_TOKEN, { drive: 'dagboard', token: storage.token });
            return continued(call, call(STORAGE_USE_DRIVE, { drive: 'dagboard', name: 'workspace' }));
          },
        };
      }
      const drive = new FakeDrive(provider);
      const folder = () => new FakeDriveFolder(drive, drive.child(drive.appFolder().id, 'workspace')!.id);
      return {
        folder, drives: new Drives({ fetch: drive.fetch }), files: () => folder().files(),
        use: async (call) => {
          await call(STORAGE_DRIVE_TOKEN, { drive: provider, token: drive.token });
          return continued(call, call(STORAGE_USE_DRIVE, { drive: provider, name: 'workspace' }));
        },
      };
    };
    const gitFiles = (place: Place) => [...place.files().keys()].filter((path) => path.startsWith('.git/'));
    const packedOf = (place: Place) => decode(place.files().get('.git/packed-refs') ?? new Uint8Array());
    // The folder as the user downloads it, its empty folders too, on disk
    const downloaded = (place: ReturnType<typeof inThisDrive>): string => {
      const tree = mkdtempSync(join(tmpdir(), 'mq-drive-forks-'));
      roots.push(tree);
      place.folder().folders().forEach((path) => mkdirSync(join(tree, path), { recursive: true }));
      place.files().forEach((bytes, path) => writeFileSync(join(tree, path), bytes));
      return tree;
    };

    it("keeps a fork as a ref of the folder's packs-only git, which git reads once downloaded, and a second browser keeps it from there", async () => {
      const place = inThisDrive();
      const made = await forked(await pinnedIn(place));
      expect(lockOf(place.files()).commits).toEqual([{
        repo: NAMESPACE, commit: made.commit, tree: expect.any(String), local: true, branch: 'rates-pricing', base: { commit: FIRST, tree: expect.any(String) }, library: 'rates',
      }]);
      expect(gitPaths(place.files())).toEqual([]);
      // Packs, packed-refs, HEAD and the app's marker, and no loose object or ref
      expect(gitFiles(place)).toEqual([
        '.git/HEAD', '.git/dagboard', expect.stringMatching(/^\.git\/objects\/pack\/pack-[0-9a-f]{40}\.idx$/), expect.stringMatching(/^\.git\/objects\/pack\/pack-[0-9a-f]{40}\.pack$/),
        '.git/packed-refs',
      ]);
      expect(packedOf(place)).toMatch(new RegExp(`^# pack-refs with: .*\\n[0-9a-f]{40} ${FORK_REF}\\n$`));

      const tree = downloaded(place);
      git(tree, 'fsck', '--strict', '--no-dangling');
      expect(git(tree, 'for-each-ref', '--format=%(refname)').trim()).toBe(FORK_REF);
      expect(git(tree, 'show', `${FORK_REF}:rates/fx/convert.py`)).toBe(FORKED);
      expect(git(tree, 'log', '--format=%s', FORK_REF).trim().split('\n')).toEqual(['Change fx.convert', `${NAMESPACE} at ${FIRST}`]);
      const copied = JSON.parse(git(tree, 'show', `${FORK_REF}:.dagboard-fork.json`)) as { commit: string; tree: string[][] };
      expect(copied.commit).toBe(made.commit);
      expect(copied.tree.map(([path]) => path)).toContain('README.md');

      const files = gitFiles(place);
      const packed = packedOf(place);
      const second = await keptBy(place, made);
      // Its sync writes the same copy, so the ref and the pack stay as they are
      await second.call(STORAGE_SYNC);
      expect(gitFiles(place)).toEqual(files);
      expect(packedOf(place)).toBe(packed);
      expect(gitPaths(place.files())).toEqual([]);
    });

    it('moves the ref as the fork grows, in one pack, and removes it and the pack once no dagboard pins the fork', async () => {
      const place = inThisDrive();
      const first = await pinnedIn(place);
      const made = await forked(first);
      const pack = gitFiles(place).find((path) => path.endsWith('.pack'));
      const again = await first.client.unary(SOURCES_COMMIT_GIT_BRICK, {
        dagboard: 'Pricing', brick: made.brick, code: FORKED.replace('* 3', '* 4'), message: 'Four times',
      }) as CommitGitBrickResponse;
      await first.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId: 'Pricing', object: { ...pricing, dag: { nodes: { 1: fn(again.brick, { x: t.float }, { '': t.float }) } } } });
      await first.call(STORAGE_SYNC);
      const packs = gitFiles(place).filter((path) => path.endsWith('.pack'));
      expect(packs).toHaveLength(1);
      expect(packs).not.toContain(pack);
      const tree = downloaded(place);
      git(tree, 'fsck', '--strict', '--no-dangling');
      expect(git(tree, 'log', '--format=%s', FORK_REF).trim().split('\n')).toEqual(['Four times', 'Change fx.convert', `${NAMESPACE} at ${FIRST}`]);

      await first.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId: 'Pricing', object: pricing });
      await first.call(STORAGE_SYNC);
      expect(lockOf(place.files()).commits).toEqual([{ repo: NAMESPACE, commit: FIRST, library: 'rates' }]);
      expect(gitFiles(place)).toEqual(['.git/HEAD', '.git/dagboard', '.git/packed-refs']);
      expect(packedOf(place)).not.toContain('refs/dagboard/');
      expect(gitPaths(place.files())).toEqual([]);
      git(downloaded(place), 'fsck', '--strict');
    });

    it('reads a fork from the forks.pack an earlier release kept in the folder, and moves it to a ref', async () => {
      // The workspace as that release kept it, the pack among its files
      const kept = onDevice({ history: false });
      const made = await forked(await pinnedIn(kept));
      expect(gitPaths(kept.files())).toEqual([FORKS]);
      const place = inThisDrive();
      await pinnedIn(place);
      for (const [path, bytes] of kept.files()) {
        place.folder().put(path, bytes);
      }
      expect(gitPaths(place.files())).toEqual([FORKS]);

      await keptBy(place, made);
      expect(gitPaths(place.files())).toEqual([]);
      expect(packedOf(place)).toContain(FORK_REF);
      git(downloaded(place), 'fsck', '--strict', '--no-dangling');
      // And a browser that starts from the ref keeps it too
      await keptBy(place, made);
    });

    it("leaves a ref it can't read for the browser that keeps the fork, whose next sync writes it again", async () => {
      const place = inThisDrive();
      const first = await pinnedIn(place);
      const made = await forked(first);
      const packed = packedOf(place);
      // The ref moved back to the copy of the library's commit, which isn't the fork
      const elsewhere = git(downloaded(place), 'rev-parse', `${FORK_REF}^`).trim();
      const copy = /^([0-9a-f]{40}) /m.exec(packed)![1]!;
      place.folder().put('.git/packed-refs', packed.replace(copy, elsewhere));

      const second = browser(place, { online: false });
      await expect(place.use(second.call)).resolves.toMatchObject({ location: 'folder', skipped: 1 });
      expect(await errorOf(computed(second.client, made.brick))).toMatchObject({ code: Code.NOT_FOUND });
      expect(packedOf(place)).toBe(packed.replace(copy, elsewhere));

      await first.call(STORAGE_SYNC);
      expect(packedOf(place)).toBe(packed);
      await keptBy(place, made);
    });

    it("keeps a fork in forks.pack in a folder whose git is the user's own, which it leaves alone", async () => {
      const place = inThisDrive();
      const first = await pinnedIn(place);
      // The user's own repo, with a config and no marker of the app's
      place.folder().put('.git/config', '[core]\n\trepositoryformatversion = 0\n');
      place.folder().put('.git/HEAD', 'ref: refs/heads/main\n');
      const made = await forked(first);
      expect(gitPaths(place.files())).toEqual([FORKS]);
      expect(gitFiles(place)).toEqual(['.git/HEAD', '.git/config']);
      await keptBy(place, made);
    });

    if (provider === 'dagboard') {
      it("keeps a fork in forks.pack where the account refuses the git's pack, as one larger than a file may be", async () => {
        const place = inThisDrive();
        place.storage!.fail = (request) => (request.method === 'PUT' && /name=pack-[0-9a-f]+\.pack/.test(request.url)
          ? new Response(JSON.stringify({ error: 'The pack is larger than a file may be', code: 'STORAGE_FILE_TOO_LARGE' }), { status: 413 })
          : undefined);
        const made = await forked(await pinnedIn(place));
        expect(gitPaths(place.files())).toEqual([FORKS]);
        // The repo the app made, without a pack or a ref
        expect(gitFiles(place)).toEqual(['.git/HEAD', '.git/dagboard']);
        expect(place.storage!.requests.some((request) => /^PUT .*name=pack-[0-9a-f]+\.pack/.test(request))).toBe(true);
        await keptBy(place, made);
      });
    }
  });

  // GitHub keeps each fork as a ref, refs/dagboard/forks/<branch>/<local branch>, of the copy as a
  // git server keeps it. GitLab keeps it as the branch dagboard/forks/<branch>/<local branch>, each
  // copy a commit of GitLab's on the workspace's branch, with FORK_FILE at the top, the copy's files
  // under .dagboard-fork/, and the copy it stands for named in its message
  describe.each([
    { name: 'GitHub', make: () => new FakeGitHub({ clock: () => Date.parse(NOW) }), ref: 'refs/dagboard/forks/main/rates-pricing', refused: 'refs/dagboard/', folder: '' },
    { name: 'GitLab', make: () => new FakeGitLab({ clock: () => Date.parse(NOW) }), ref: 'refs/heads/dagboard/forks/main/rates-pricing', refused: 'dagboard/', folder: '.dagboard-fork/' },
  ])('kept in a repo on $name', ({ name, make, ref: FORK_REF, refused, folder }) => {
    const PREFIX = FORK_REF.slice(0, FORK_REF.indexOf('/forks/'));
    const onHost = () => inRepo(make())();
    // The copy the ref stands for: its commit on GitHub, and the one its commit's message names on GitLab
    const copyAt = ({ host, repo }: ReturnType<typeof onHost>) => {
      const at = host.refs(repo, PREFIX)[FORK_REF];
      return name === 'GitHub' ? at : /^Dagboard-Fork-Copy: ([0-9a-f]{40})$/m.exec(host.logOf(repo, FORK_REF)[0] ?? '')?.[1];
    };

    it(`keeps a fork as a ref of the workspace's repo on ${name}, with the library's history copied, and a second browser keeps it from there`, async () => {
      const place = onHost();
      const { host, repo } = place;
      const made = await forked(await pinnedIn(place));
      expect(lockOf(place.files()).commits).toEqual([{
        repo: NAMESPACE, commit: made.commit, tree: expect.any(String), local: true, branch: 'rates-pricing', base: { commit: FIRST, tree: expect.any(String) }, library: 'rates',
      }]);
      expect(gitPaths(place.files())).toEqual([]);
      const refs = host.refs(repo, PREFIX);
      expect(Object.keys(refs)).toEqual([FORK_REF]);
      expect(host.fileAt(repo, FORK_REF, `${folder}rates/fx/convert.py`)).toBe(FORKED);
      expect(host.logOf(repo, FORK_REF).slice(0, 2).map((message) => message.split('\n')[0])).toEqual(['Change fx.convert', `${NAMESPACE} at ${FIRST}`]);
      // Each copy names the commit it copies, with its whole tree, the files the browser doesn't keep too
      const copied = JSON.parse(host.fileAt(repo, FORK_REF, '.dagboard-fork.json')!) as { commit: string; tree: string[][] };
      expect(copied.commit).toBe(made.commit);
      expect(copied.tree.map(([path]) => path)).toContain('README.md');
      expect(host.pathsAt(repo, FORK_REF)).not.toContain(`${folder}README.md`);
      if (name === 'GitHub') {
        // The copy as a git server keeps it, of the library's files alone
        expect(host.pathsAt(repo, FORK_REF)).toEqual(expect.arrayContaining(['.dagboard-fork.json', 'rates/fx/convert.py']));
        expect(host.pathsAt(repo, FORK_REF)).not.toContain('.dagboard/lock.json');
      } else {
        // Each of GitLab's commits names its copy, and runs no pipeline
        expect(host.logOf(repo, FORK_REF)[0]).toMatch(/\n\n\[skip ci\]\nDagboard-Fork-Copy: [0-9a-f]{40}\n$/);
      }

      const second = await keptBy(place, made);
      // Its sync writes the same copy, so the ref stays where it is
      await second.call(STORAGE_SYNC);
      expect(host.refs(repo, PREFIX)).toEqual(refs);
      expect(gitPaths(place.files())).toEqual([]);
    });

    it('moves the ref as the fork grows, writing only the new copy', async () => {
      const place = onHost();
      const { host, repo } = place;
      const first = await pinnedIn(place);
      const made = await forked(first);
      const again = await first.client.unary(SOURCES_COMMIT_GIT_BRICK, {
        dagboard: 'Pricing', brick: made.brick, code: FORKED.replace('* 3', '* 4'), message: 'Four times',
      }) as CommitGitBrickResponse;
      await first.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId: 'Pricing', object: { ...pricing, dag: { nodes: { 1: fn(again.brick, { x: t.float }, { '': t.float }) } } } });
      const asked = host.requests.length;
      await first.call(STORAGE_SYNC);
      // Beside the branch's own commit: on GitHub, the copy's tree, on the one before, and its
      // commit, and on GitLab its commit
      const writes = host.requests.slice(asked).filter((request) => /^POST .*\/(git\/(trees|commits|blobs)|repository\/commits)$/.test(request));
      expect(writes.length).toBe(name === 'GitHub' ? 2 + 2 : 1 + 1);
      expect(host.logOf(repo, FORK_REF).slice(0, 3).map((message) => message.split('\n')[0])).toEqual(['Four times', 'Change fx.convert', `${NAMESPACE} at ${FIRST}`]);
      expect(host.fileAt(repo, FORK_REF, `${folder}rates/fx/convert.py`)).toBe(FORKED.replace('* 3', '* 4'));

      const second = browser(place, { online: false });
      await expect(place.use(second.call)).resolves.toMatchObject({ location: 'folder', skipped: 0 });
      expect(await code(second.client, again.brick)).toBe(FORKED.replace('* 3', '* 4'));
      expect(await second.client.unary(SOURCES_PUBLISH_GIT_BRANCH, { brick: again.brick, to: FORK, dryRun: true })).toMatchObject({
        branch: 'rates-pricing', base: FIRST, commits: ['Change fx.convert', 'Four times'],
      });
      expect(second.asked).toEqual([]);
    });

    it("keeps a fork as a ref at an empty repo's first sync, whose first commit holds the README alone, before the ref and the lock", async () => {
      const place = onHost();
      const { host, repo } = place;
      const first = browser(place);
      await add(first.client);
      await first.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId: 'Pricing', object: pricing });
      const made = await first.client.unary(SOURCES_COMMIT_GIT_BRICK, { dagboard: 'Pricing', brick: PINNED, code: FORKED }) as CommitGitBrickResponse;
      await first.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId: 'Pricing', object: { ...pricing, dag: { nodes: { 1: fn(made.brick, { x: t.float }, { '': t.float }) } } } });
      expect(host.head(repo)).toBeUndefined();
      await place.use(first.call);
      expect(gitPaths(place.files())).toEqual([]);
      expect(Object.keys(host.refs(repo, PREFIX))).toEqual([FORK_REF]);
      expect(host.fileAt(repo, FORK_REF, `${folder}rates/fx/convert.py`)).toBe(FORKED);
      // The README alone, then the rest, with the lock that pins the fork
      expect(host.log(repo)).toEqual([expect.stringMatching(/^Save /), 'Update the workspace']);
      expect(host.pathsAt(repo, `refs/heads/${repo.branch}`)).toEqual(expect.arrayContaining(['README.md', '.dagboard/lock.json']));
      expect(lockOf(place.files()).commits).toEqual([expect.objectContaining({ commit: made.commit, local: true, branch: 'rates-pricing' })]);

      // The next sync finds the README the sync's own, and writes nothing
      const commits = host.log(repo).length;
      await first.call(STORAGE_SYNC);
      expect(host.log(repo)).toHaveLength(commits);
      await keptBy(place, made);
      expect(gitPaths(place.files())).toEqual([]);
    });

    it('removes the ref once no dagboard pins the fork', async () => {
      const place = onHost();
      const first = await pinnedIn(place);
      await forked(first);
      expect(Object.keys(place.host.refs(place.repo, PREFIX))).toEqual([FORK_REF]);
      await first.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId: 'Pricing', object: pricing });
      await first.call(STORAGE_SYNC);
      expect(place.host.refs(place.repo, PREFIX)).toEqual({});
      expect(lockOf(place.files()).commits).toEqual([{ repo: NAMESPACE, commit: FIRST, library: 'rates' }]);
      // A sync whose locks pin no fork asks nothing of the refs
      const asked = place.host.requests.length;
      await first.call(STORAGE_SYNC);
      expect(place.host.requests.slice(asked).filter((request) => /matching-refs|branches\?/.test(request))).toEqual([]);
    });

    it('reads a fork from the forks.pack an earlier release kept in the branch, and moves it to a ref', async () => {
      // The workspace as that release kept it: the folder's files, the pack among them
      const folder = onDevice({ history: false });
      const made = await forked(await pinnedIn(folder));
      expect(gitPaths(folder.files())).toEqual([FORKS]);
      const place = onHost();
      await place.host.commit(place.repo, 'Kept by an earlier release', Object.fromEntries([...folder.files()].filter(([path]) => !path.startsWith('.git/'))));
      expect(gitPaths(place.files())).toEqual([FORKS]);

      await keptBy(place, made);
      expect(gitPaths(place.files())).toEqual([]);
      expect(Object.keys(place.host.refs(place.repo, PREFIX))).toEqual([FORK_REF]);
      // And a browser that starts from the ref keeps it too
      await keptBy(place, made);
    });

    it("leaves a ref it can't read for the browser that keeps the fork, whose next sync writes it again", async () => {
      const place = onHost();
      const first = await pinnedIn(place);
      const made = await forked(first);
      const { host, repo } = place;
      const copy = copyAt(place);
      expect(copy).toMatch(/^[0-9a-f]{40}$/);
      // The ref moved elsewhere, to a commit that isn't a copy of the fork
      const elsewhere = host.head(repo)!;
      host.setRef(repo, FORK_REF, elsewhere);

      const second = browser(place, { online: false });
      await expect(place.use(second.call)).resolves.toMatchObject({ location: 'folder', skipped: 1 });
      expect(await errorOf(computed(second.client, made.brick))).toMatchObject({ code: Code.NOT_FOUND });
      expect(host.refs(repo, PREFIX)).toEqual({ [FORK_REF]: elsewhere });

      await first.call(STORAGE_SYNC);
      expect(copyAt(place)).toBe(copy);
      await keptBy(place, made);
    });

    it(`keeps a fork in forks.pack where ${name} refuses its ref`, async () => {
      const place = onHost();
      place.host.refuse(place.repo, refused);
      const made = await forked(await pinnedIn(place));
      expect(place.host.refs(place.repo, PREFIX)).toEqual({});
      expect(gitPaths(place.files())).toEqual([FORKS]);
      await keptBy(place, made);
    });
  });
});

describe("the user's change to a git library's brick", () => {
  const PINNED = `${NAMESPACE}@${FIRST}/fx.convert`;
  const pricing = (...ids: string[]) => ({
    '@type': 'mq.dagboard.Dagboard', dag: { nodes: Object.fromEntries(ids.map((id, i) => [i + 1, fn(id, { x: t.float }, { '': t.float })])) }, tabs: [{ name: 'Main' }],
  });
  const put = (client: Client, object: object) =>
    client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket: { ...bucket, name: '_private' }, objectId: 'Pricing', object });
  const functionIds = async (client: Client) => {
    const { object } = await client.unary('mq.object_store.SimpleObjectStore/GetObject', {
      objectRef: { bucket: { ...bucket, name: '_private' }, ref: { objectId: 'Pricing' } },
    }) as { object: { dag: { nodes: Record<string, { function: { functionId: string } }> } } };
    return Object.values(object.dag.nodes).map((node) => node.function.functionId);
  };
  const commit = (client: Client, request: object) => client.unary(SOURCES_COMMIT_GIT_BRICK, { dagboard: 'Pricing', ...request }) as Promise<CommitGitBrickResponse>;
  const pinOf = async (w: World, at: string) => {
    const key = pinnedKey(NAMESPACE, at);
    return (await w.store.get(key.type, key.id).then(({ object }) => object, () => undefined)) as Record<string, unknown> | undefined;
  };

  it("is on a branch named after the dagboard's title in any script, so two titles give two branches", async () => {
    const w = world();
    await add(w.client);
    await put(w.client, pricing(`${NAMESPACE}/fx.convert`, `${NAMESPACE}/old`));
    const branches: string[] = [];
    for (const dagboard of ['Отчёт по продажам', 'Анализ', 'विश्लेषण', 'Cafe\u0301', 'Café!']) {
      branches.push((await commit(w.client, { brick: PINNED, code: FORKED, dagboard })).branch);
    }
    expect(branches).toEqual(['rates-отчёт-по-продажам', 'rates-анализ', 'rates-विश्लेषण', 'rates-café', 'rates-café']);
  });

  it('is a commit on a local branch, which the dagboard pins with the rest of the library, its sibling module included', async () => {
    const w = world();
    await add(w.client);
    await put(w.client, pricing(`${NAMESPACE}/fx.convert`, `${NAMESPACE}/old`));
    expect(await functionIds(w.client)).toEqual([PINNED, `${NAMESPACE}@${FIRST}/old`]);

    const made = await commit(w.client, { brick: PINNED, code: FORKED });
    const local = made.commit;
    expect(made).toEqual({ brick: `${NAMESPACE}@${local}/fx.convert`, commit: local, branch: 'rates-pricing' });
    expect(local).toMatch(/^[0-9a-f]{40}$/);
    // Kept, trusted, as the user's own change
    expect(await pinOf(w, local)).toEqual({
      '@type': 'google.protobuf.Struct', repo: NAMESPACE, commit: local, local: true, kept: expect.any(String), trusted: expect.any(String),
    });
    expect(await w.commits()).toEqual([FIRST, local].sort());

    // The dagboard pins it, for both its bricks of the library
    await put(w.client, pricing(made.brick, `${NAMESPACE}@${local}/old`));
    expect(await functionIds(w.client)).toEqual([made.brick, `${NAMESPACE}@${local}/old`]);
    expect(await code(w.client, made.brick)).toBe(FORKED);
    expect(await computed(w.client, made.brick)).toBe(5);
    // The module it imports is there, as it was
    expect(await code(w.client, `${NAMESPACE}@${local}/old`)).toBe(OLD);

    // A second change follows the first on its branch
    const again = await commit(w.client, { brick: made.brick, code: FORKED.replace('* 3', '* 4'), message: 'Four times' });
    expect(again.branch).toBe('rates-pricing');
    expect(again.commit).not.toBe(local);
  });

  it("is refused for a commit the workspace doesn't keep, or whose code the user hasn't trusted, and for a brick the commit hasn't", async () => {
    const w = world();
    await add(w.client);
    await put(w.client, pricing(`${NAMESPACE}/fx.convert`));
    expect(await errorOf(commit(w.client, { brick: `${NAMESPACE}@${SECOND}/fx.convert`, code: FORKED }))).toMatchObject({ code: Code.NOT_FOUND });
    expect(await errorOf(commit(w.client, { brick: `${NAMESPACE}@${FIRST}/fx.nothing`, code: FORKED }))).toMatchObject({ code: Code.NOT_FOUND });
    expect(await errorOf(commit(w.client, { brick: `${NAMESPACE}/fx.convert`, code: FORKED }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    const key = pinnedKey(NAMESPACE, FIRST);
    const untrusted = { ...(await pinOf(w, FIRST)) };
    delete untrusted.trusted;
    await w.store.save({ type: key.type, id: key.id, object: untrusted as never });
    const refused = await errorOf(commit(w.again(), { brick: PINNED, code: FORKED }));
    expect(refused).toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(infoOf(refused)).toMatchObject({ reason: UNTRUSTED_SOURCE });
  });

  it("travels in the dagboard's bundle, marked local, and runs offline in another workspace", async () => {
    const w = world();
    await add(w.client);
    await put(w.client, pricing(`${NAMESPACE}/fx.convert`));
    const made = await commit(w.client, { brick: PINNED, code: FORKED });
    await put(w.client, pricing(made.brick));
    const bundle = await w.client.unary(EXPORT_BUNDLE, { dagboards: ['Pricing'] }) as Uint8Array;
    const lock = JSON.parse(decode(unzip(bundle).get('.dagboard/lock.json')!)) as { commits: object[] };
    expect(lock.commits).toEqual([{
      repo: NAMESPACE, commit: made.commit, tree: expect.stringMatching(/^[0-9a-f]{40}$/), local: true, branch: 'rates-pricing',
      base: { commit: FIRST, tree: expect.stringMatching(/^[0-9a-f]{40}$/) }, library: 'rates',
    }]);

    const other = world();
    await other.client.unary(IMPORT_BUNDLE, { bundle, conflicts: 'replace', source: 'Pricing.zip' });
    expect(await pinOf(other, made.commit)).toMatchObject({ local: true, trusted: expect.any(String) });
    expect(await code(other.client, made.brick)).toBe(FORKED);
    expect(await code(other.client, `${NAMESPACE}@${made.commit}/old`)).toBe(OLD);
    expect(await computed(other.client, made.brick)).toBe(5);
    expect(other.asked).toEqual([]);
  });

  it("is published from a workspace restored from its backup, which keeps the user's commits back to the repo's, checked", async () => {
    const w = world();
    await add(w.client);
    await put(w.client, pricing(`${NAMESPACE}/fx.convert`));
    const made = await commit(w.client, { brick: PINNED, code: FORKED });
    const again = await commit(w.client, { brick: made.brick, code: FORKED.replace('* 3', '* 4'), message: 'Four times' });
    await put(w.client, pricing(again.brick));
    const backup = await w.client.unary(EXPORT_BUNDLE, {}) as Uint8Array;

    const ada = fork([FIRST]);
    const restored = world(ada.wrap);
    await restored.client.unary(IMPORT_BUNDLE, { bundle: backup, conflicts: 'replace', source: 'workspace.zip' });
    expect(await code(restored.client, again.brick)).toBe(FORKED.replace('* 3', '* 4'));
    const published = await restored.client.unary(SOURCES_PUBLISH_GIT_BRANCH, { brick: again.brick, to: FORK }, {
      metadata: { [HOST_TOKEN_METADATA]: TOKEN },
    }) as PublishGitBranchResponse;
    expect(published).toEqual({
      branch: 'rates-pricing', base: FIRST, commits: ['Change fx.convert', 'Four times'], brick: `${FORK_NAMESPACE}@${again.commit}/fx.convert`, commit: again.commit,
    });
    expect(ada.refs).toEqual({ 'rates-pricing': again.commit });
    // Its local branch is back, so the next change follows the restored one
    const later = await commit(restored.client, { brick: again.brick, code: FORKED.replace('* 3', '* 5'), message: 'Five times' });
    expect(later.branch).toBe('rates-pricing');
    expect((await restored.client.unary(SOURCES_PUBLISH_GIT_BRANCH, { brick: later.brick, to: FORK, dryRun: true }) as PublishGitBranchResponse).commits)
      .toEqual(['Change fx.convert', 'Four times', 'Five times']);

    // A lock that starts the chain on another commit than the pack's is refused
    const files = unzip(backup);
    const lock = JSON.parse(decode(files.get('.dagboard/lock.json')!)) as { commits: { base: { commit: string } }[] };
    lock.commits[0]!.base.commit = SECOND;
    files.set('.dagboard/lock.json', new TextEncoder().encode(JSON.stringify(lock)));
    expect(await errorOf(world().client.unary(IMPORT_BUNDLE, { bundle: zip(files), conflicts: 'replace', source: 'workspace.zip' })))
      .toMatchObject({ code: Code.INVALID_ARGUMENT });
  });
});

describe("a git library's other versions", () => {
  // As GitHub reads a repo's path in any case, which the fake doesn't
  const REPO = 'github.com/Acme/Rates';
  const versions = (client: Client) => client.unary(SOURCES_GIT_VERSIONS, { repo: REPO }) as Promise<GitVersions>;
  const review = (client: Client, request: object) =>
    client.unary(SOURCES_REVIEW_GIT_VERSION, { repo: REPO, from: KEPT, to: KEPT_2, bricks: ['fx.convert', 'old'], ...request }) as Promise<GitVersionReview>;
  const pinOf = async (w: World, at: string) => {
    const key = pinnedKey(NAMESPACE, at);
    return (await w.store.get(key.type, key.id).then(({ object }) => object, () => undefined)) as Record<string, unknown> | undefined;
  };

  it("are its version tags, as the host lists them, and its default branch's head, in 3 requests", async () => {
    const w = world();
    w.branches.main = SECOND;
    expect(await versions(w.client)).toEqual({
      repo: NAMESPACE,
      tags: [{ name: 'v1.3.0', commit: KEPT_2 }, { name: 'v1.2.0', commit: KEPT }, { name: 'rates/v1.1.0', commit: FIRST }],
      head: { branch: 'main', commit: SECOND },
      local: [],
    });
    expect(w.asked).toEqual([API, `${API}/commits/main`, `${API}/tags?per_page=100`]);
  });

  it('name the commits only the workspace has, which have no versions to review without their base', async () => {
    const w = world();
    const LOCAL = 'cafe'.repeat(10);
    const key = pinnedKey(NAMESPACE, LOCAL);
    await w.store.save({ type: key.type, id: key.id, object: pinObject({ repo: NAMESPACE, commit: LOCAL, local: true, kept: NOW, trusted: NOW }) });
    expect(await versions(w.client)).toMatchObject({ local: [LOCAL], bases: {} });
    expect(await errorOf(review(w.client, { to: LOCAL }))).toMatchObject({ code: Code.FAILED_PRECONDITION, message: expect.stringContaining('only this workspace has') });
    expect(await errorOf(review(w.client, { from: LOCAL }))).toMatchObject({ code: Code.FAILED_PRECONDITION, message: expect.stringContaining('starts on') });
  });

  it("from the user's change, are reviewed from its base, with the change they leave out, unmerged", async () => {
    const w = world();
    await review(w.client, {});
    await w.client.unary(SOURCES_TRUST_GIT_VERSION, { repo: NAMESPACE, commit: KEPT, tag: 'v1.2.0' });
    const made = await w.client.unary(SOURCES_COMMIT_GIT_BRICK, { brick: `${NAMESPACE}@${KEPT}/fx.convert`, code: FORKED, dagboard: 'Pricing' }) as CommitGitBrickResponse;
    const again = await w.client.unary(SOURCES_COMMIT_GIT_BRICK, { brick: made.brick, code: FORKED.replace('* 3', '* 4'), dagboard: 'Pricing' }) as CommitGitBrickResponse;
    const LOCAL = again.commit;
    expect(await versions(w.client)).toMatchObject({ local: expect.arrayContaining([made.commit, LOCAL]), bases: { [made.commit]: KEPT, [LOCAL]: KEPT } });

    const reviewed = await review(w.client, { from: LOCAL, bricks: ['fx.convert'] });
    // What the host's version changes from the base, as from the base itself
    expect(reviewed).toMatchObject({ from: LOCAL, to: KEPT_2, commits: ['Convert without x'], local: { base: KEPT } });
    expect(reviewed.files.map(({ path, change }) => [path, change])).toEqual((await review(w.client, {})).files.map(({ path, change }) => [path, change]));
    // And the user's changes, both commits of them, which it leaves out
    expect(reviewed.local!.files.map(({ path, change }) => [path, change])).toEqual([['rates/fx/convert.py', 'changed']]);
    expect(reviewed.local!.files[0]!.diff).toContain('+    return old(x) * 4');
    expect(reviewed.bricks[0]).toMatchObject({ path: 'fx.convert', present: true, after: { outputs: [{ name: '' }] } });

    // Back to the base, with nothing of the host's to review
    const base = await review(w.client, { from: LOCAL, to: KEPT, bricks: [] });
    expect(base).toMatchObject({ commits: [], files: [], local: { base: KEPT } });
    expect(base.local!.files).toHaveLength(1);
    // A review from the host's commit has none of it
    expect(await review(w.client, {})).not.toHaveProperty('local');
  });

  it("are refused for a repo that isn't one, and once the host's requests without an account are used up", async () => {
    const w = world();
    expect(await errorOf(w.client.unary(SOURCES_GIT_VERSIONS, { repo: 'example.com/acme/rates' }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    const limited = new Sources({
      browser: w.store, libraries: () => [],
      drivers: [new GitSources({
        git: { roots: ROOTS, fetch: async () => new Response('{}', { status: 403, headers: { 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': '1793065200' } }) },
        hosts: () => ({ hosts: new Map(), close: () => {} }),
      })],
    });
    closing.push(() => limited.close());
    expect(await errorOf(limited.gitVersions(REPO))).toMatchObject({
      code: Code.RESOURCE_EXHAUSTED, message: expect.stringContaining('github.com has had all the requests it takes from this computer without an account for now'),
    });
  });

  it('are refused as empty for a repo with no commit yet, as adding it is, which GitHub answers with 409', async () => {
    const empty = `${ROOTS.githubApi}/repos/Acme/Empty`;
    const w = world((fetch) => async (url, init) => {
      if (url === empty) {
        return new Response('{"default_branch":"main"}', { headers: { 'Content-Type': 'application/json' } });
      }
      return url.startsWith(`${empty}/`) ? new Response('{"message":"Git Repository is empty."}', { status: 409 }) : fetch(url, init);
    });
    const info = { '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: EMPTY_REPO, domain: GIT_HOSTS_ERROR_DOMAIN, metadata: { repo: 'github.com/Acme/Empty' } };
    for (const refused of [
      await errorOf(add(w.client, { kind: 'git', repo: 'https://github.com/Acme/Empty' })),
      await errorOf(add(w.client, { kind: 'git', repo: 'https://github.com/Acme/Empty', ref: 'v1' })),
      await errorOf(w.client.unary(SOURCES_GIT_VERSIONS, { repo: 'github.com/Acme/Empty' })),
    ]) {
      expect(refused).toMatchObject({ code: Code.FAILED_PRECONDITION, message: 'The repo github.com/Acme/Empty is empty: it has no commit yet.' });
      expect(infoOf(refused)).toEqual(info);
    }
    expect(await list(w.client)).toHaveLength(1);
  });

  it("are reviewed as the commits and files they change, with the bricks' metadata the repo keeps at both, and run nothing", async () => {
    const w = world();
    const reviewed = await review(w.client, {});
    expect(reviewed).toMatchObject({ repo: NAMESPACE, from: KEPT, to: KEPT_2, commits: ['Convert without x'], skipped: [] });
    expect(reviewed.files.map(({ path, change }) => [path, change])).toEqual([
      ['.dagboard/bricks/fx/convert.json', 'changed'], ['.dagboard/bricks/old.json', 'removed'], ['rates/fx/convert.py', 'changed'], ['rates/old.py', 'removed'],
    ]);
    const [convert, old] = reviewed.bricks;
    expect(convert).toMatchObject({ path: 'fx.convert', present: true, before: { inputs: [{ name: 'x' }] }, after: { outputs: [{ name: '' }] } });
    expect(convert!.after!.inputs ?? []).toEqual([]);
    expect(old).toMatchObject({ path: 'old', present: false, before: { inputs: [{ name: 'x' }] } });
    expect(old).not.toHaveProperty('after');
    // A brick whose metadata the repo doesn't keep is there, unchecked, and no code ran
    const unkept = await review(w.client, { from: FIRST, to: SECOND, bricks: ['fx.convert'] });
    expect(unkept.bricks).toEqual([{ path: 'fx.convert', present: true }]);
    expect(w.sourceHosts).toEqual([]);
    expect(w.host.requests).toEqual([]);
    // The target is kept, for an hour, untrusted
    expect(await w.commits()).toEqual([FIRST, SECOND, KEPT, KEPT_2].sort());
    expect(await pinOf(w, KEPT_2)).toBeUndefined();
    expect(await errorOf(review(w.client, { to: 'v1.3.0' }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
  });

  it('are kept, trusted, with their tag, once the user trusts them, and a dagboard that pins them runs them', async () => {
    const w = world();
    await review(w.client, {});
    const PINNED = `${NAMESPACE}@${KEPT_2}/fx.convert`;
    expect(await errorOf(computed(w.client, PINNED))).toMatchObject({ code: Code.NOT_FOUND });
    expect(await w.client.unary(SOURCES_TRUST_GIT_VERSION, { repo: 'github.com/Acme/Rates', commit: KEPT_2, tag: 'v1.3.0' })).toEqual({});
    expect(await pinOf(w, KEPT_2)).toEqual({
      '@type': 'google.protobuf.Struct', repo: NAMESPACE, commit: KEPT_2, tag: 'v1.3.0', kept: expect.any(String), trusted: expect.any(String),
    });
    expect(await computed(w.client, PINNED)).toBe(2);
    await w.client.unary('mq.object_store.SimpleObjectStore/PutObject', {
      bucket: { ...bucket, name: '_private' }, objectId: 'Pricing',
      object: { '@type': 'mq.dagboard.Dagboard', dag: { nodes: { 1: fn(PINNED, {}, { '': t.float }) } }, tabs: [{ name: 'Main' }] },
    });
    // Trusted again, it keeps the tag it has
    await w.client.unary(SOURCES_TRUST_GIT_VERSION, { repo: NAMESPACE, commit: KEPT_2 });
    expect(await pinOf(w, KEPT_2)).toMatchObject({ tag: 'v1.3.0' });
    for (const request of [{ commit: 'v1.3.0' }, { commit: KEPT_2, tag: 'latest' }]) {
      expect(await errorOf(w.client.unary(SOURCES_TRUST_GIT_VERSION, { repo: NAMESPACE, ...request }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    }
  });
});

// The SHA-1 git names an object by
const objectSha = (type: string, bytes: Uint8Array) => createHash('sha1').update(`${type} ${bytes.length}\0`).update(bytes).digest('hex');

// The SHA-1 of the tree of these files, by path, as git builds it, with a tree for each folder
function treeOf(files: ReadonlyMap<string, { mode: string; sha: string }>): string {
  const entries = new Map<string, { mode: string; sha: string }>();
  const folders = new Map<string, Map<string, { mode: string; sha: string }>>();
  for (const [path, file] of files) {
    const [name, ...rest] = path.split('/') as [string, ...string[]];
    if (rest.length === 0) {
      entries.set(name, file);
    } else {
      folders.set(name, (folders.get(name) ?? new Map()).set(rest.join('/'), file));
    }
  }
  folders.forEach((inner, name) => entries.set(name, { mode: '40000', sha: treeOf(inner) }));
  const key = (name: string, mode: string) => Buffer.from(mode === '40000' ? `${name}/` : name);
  const sorted = [...entries].sort(([a, x], [b, y]) => Buffer.compare(key(a, x.mode), key(b, y.mode)));
  return objectSha('tree', Buffer.concat(sorted.flatMap(([name, { mode, sha }]) => [Buffer.from(`${mode} ${name}\0`), Buffer.from(sha, 'hex')])));
}

const FORK_API = `${ROOTS.githubApi}/repos/Ada/Rates`;
const FORK = { host: 'github.com', path: 'Ada/Rates' } as const;
const FORK_NAMESPACE = 'github.com/ada/rates';
const TOKEN = 'test-token-of-ada-0123456789';

interface Fork {
  wrap: (fetch: Fetch) => Fetch;
  refs: Record<string, string>;
  commits: Map<string, { tree: string; parent: string; message: string }>;
  /** Each request, as `<method> <url>`, and the token it came with. */
  asked: { request: string; token?: string }[];
}

// GitHub's git API for Ada/Rates, a fork of Acme/Rates with its commits `has`, which builds blobs,
// trees on a base tree, commits and refs, naming each by the SHA-1 git names it by, or with
// `renames`, commits by another, and moves a ref only on to a commit that follows it, as GitHub does
function fork(has: string[], { renames = false }: { renames?: boolean } = {}): Fork {
  const trees = new Map<string, Map<string, { mode: string; sha: string }>>();
  const commits: Fork['commits'] = new Map();
  for (const commit of has) {
    const files = new Map([...COMMITS[commit]!.files].map(([path, bytes]) => [path, { mode: '100644', sha: blobSha(bytes) }]));
    trees.set(treeOf(files), files);
    commits.set(commit, { tree: treeOf(files), parent: COMMITS[commit]!.parent ?? '', message: COMMITS[commit]!.message });
  }
  const refs: Record<string, string> = {};
  const asked: Fork['asked'] = [];
  const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
  const missing = () => new Response('{"message":"Not Found"}', { status: 404 });
  const follows = (sha: string, from: string) => {
    for (let at: string | undefined = sha; at; at = commits.get(at)?.parent) {
      if (at === from) {
        return true;
      }
    }
    return false;
  };
  const wrap = (upstream: Fetch): Fetch => async (url, init) => {
    if (!url.startsWith(FORK_API)) {
      return upstream(url, init);
    }
    const method = init?.method ?? 'GET';
    const path = url.slice(FORK_API.length);
    asked.push({ request: `${method} ${path}`, ...(init?.headers?.Authorization !== undefined && { token: init.headers.Authorization }) });
    const body = (init?.body === undefined ? {} : JSON.parse(init.body)) as Record<string, never>;
    if (method === 'GET' && path === '') {
      return json({ default_branch: 'main' });
    }
    if (method === 'GET' && path.startsWith('/git/commits/')) {
      const commit = commits.get(path.slice('/git/commits/'.length));
      return commit === undefined ? missing() : json({ tree: { sha: commit.tree } });
    }
    if (method === 'POST' && path === '/git/blobs') {
      return json({ sha: blobSha(Buffer.from(body.content, 'base64')) });
    }
    if (method === 'POST' && path === '/git/trees') {
      const files = new Map(trees.get(body.base_tree)!);
      for (const { path: at, mode, sha } of body.tree as { path: string; mode: string; sha: string | null }[]) {
        if (sha === null) {
          files.delete(at);
        } else {
          files.set(at, { mode, sha });
        }
      }
      trees.set(treeOf(files), files);
      return json({ sha: treeOf(files) });
    }
    if (method === 'POST' && path === '/git/commits') {
      const { message, tree, parents: [parent], author, committer } = body as unknown as {
        message: string; tree: string; parents: [string]; author: { name: string; email: string; date: string }; committer: typeof author;
      };
      const who = ({ name, email, date }: typeof author) => `${name} <${email}> ${Date.parse(date) / 1000} +0000`;
      const text = `tree ${tree}\nparent ${parent}\nauthor ${who(author)}\ncommitter ${who(committer)}\n\n${message}`;
      const sha = objectSha('commit', Buffer.from(renames ? `${text}renamed` : text));
      commits.set(sha, { tree, parent, message });
      return json({ sha });
    }
    const ref = /^\/git\/refs?\/heads\/(.+)$/.exec(path)?.[1];
    if (method === 'GET' && ref !== undefined) {
      return refs[ref] === undefined ? missing() : json({ object: { sha: refs[ref] } });
    }
    if (method === 'POST' && path === '/git/refs') {
      const name = (body.ref as string).slice('refs/heads/'.length);
      if (refs[name] !== undefined) {
        return new Response('{"message":"Reference already exists"}', { status: 422 });
      }
      refs[name] = body.sha;
      return json({});
    }
    if (method === 'PATCH' && ref !== undefined) {
      if (!follows(body.sha, refs[ref]!)) {
        return new Response('{"message":"Update is not a fast forward"}', { status: 422 });
      }
      refs[ref] = body.sha;
      return json({});
    }
    return missing();
  };
  return { wrap, refs, commits, asked };
}

describe("the user's change to a git library's brick, published to their fork", () => {
  const PINNED = `${NAMESPACE}@${FIRST}/fx.convert`;
  const FOUR = FORKED.replace('* 3', '* 4');
  const pricing = {
    '@type': 'mq.dagboard.Dagboard', dag: { nodes: { 1: fn(`${NAMESPACE}/fx.convert`, { x: t.float }, { '': t.float }) } }, tabs: [{ name: 'Main' }],
  };
  const put = (client: Client) =>
    client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket: { ...bucket, name: '_private' }, objectId: 'Pricing', object: pricing });
  const commit = (client: Client, brick: string, code: string, message?: string) =>
    client.unary(SOURCES_COMMIT_GIT_BRICK, { dagboard: 'Pricing', brick, code, ...(message !== undefined && { message }) }) as Promise<CommitGitBrickResponse>;
  // With the token, but for `token: null`
  const publish = (client: Client, brick: string, { to = FORK as object, dryRun = false, token = TOKEN as string | null } = {}) =>
    client.unary(SOURCES_PUBLISH_GIT_BRANCH, { brick, to, ...(dryRun && { dryRun }) }, {
      metadata: token === null ? {} : { [HOST_TOKEN_METADATA]: token },
    }) as Promise<PublishGitBranchResponse>;
  const pinOf = async (w: World, repo: string, at: string) => {
    const key = pinnedKey(repo, at);
    return (await w.store.get(key.type, key.id).then(({ object }) => object, () => undefined)) as Record<string, unknown> | undefined;
  };
  // Two changes of the user's, on the branch rates-pricing
  const changed = async (w: World) => {
    await add(w.client);
    await put(w.client);
    const first = await commit(w.client, PINNED, FORKED);
    return commit(w.client, first.brick, FOUR, 'Four times');
  };

  it("pushes the user's commits to their fork's branch as the app made them, and pins the commit pushed", async () => {
    const ada = fork([FIRST]);
    const w = world(ada.wrap);
    const made = await changed(w);

    // A dry run says what the push sends, and asks nothing of the host
    const dry = await publish(w.client, made.brick, { dryRun: true, token: null });
    expect(dry).toEqual({ branch: 'rates-pricing', base: FIRST, commits: ['Change fx.convert', 'Four times'] });
    expect(ada.asked).toEqual([]);

    const published = await publish(w.client, made.brick);
    // GitHub names each commit as the app did
    expect(published).toEqual({
      branch: 'rates-pricing', base: FIRST, commits: ['Change fx.convert', 'Four times'], brick: `${FORK_NAMESPACE}@${made.commit}/fx.convert`, commit: made.commit,
    });
    expect(ada.refs).toEqual({ 'rates-pricing': made.commit });
    expect(ada.commits.get(made.commit)?.message).toBe('Four times\n');
    expect(new Set(ada.asked.map(({ token }) => token))).toEqual(new Set([`Bearer ${TOKEN}`]));
    // Pinned and trusted in the fork, as the user's own code, which the workspace keeps already
    expect(await pinOf(w, FORK_NAMESPACE, made.commit)).toEqual({
      '@type': 'google.protobuf.Struct', repo: FORK_NAMESPACE, commit: made.commit, kept: expect.any(String), trusted: expect.any(String),
    });
    expect(await code(w.client, published.brick!)).toBe(FOUR);
    expect(await code(w.client, `${FORK_NAMESPACE}@${made.commit}/old`)).toBe(OLD);

    // Again, the branch is there already
    ada.asked.splice(0);
    expect(await publish(w.client, made.brick)).toEqual(published);
    expect(ada.asked.filter(({ request }) => /refs/.test(request) && !request.startsWith('GET'))).toEqual([]);

    // A later change moves the branch on
    const later = await commit(w.client, made.brick, FORKED.replace('* 3', '* 5'), 'Five times');
    expect((await publish(w.client, later.brick)).commit).toBe(later.commit);
    expect(ada.refs).toEqual({ 'rates-pricing': later.commit });
  });

  it('keeps the commit pushed, with its tree, where the host names it by another SHA-1', async () => {
    const ada = fork([FIRST], { renames: true });
    const w = world(ada.wrap);
    const made = await changed(w);
    const published = await publish(w.client, made.brick);
    expect(published.commit).not.toBe(made.commit);
    expect(ada.refs).toEqual({ 'rates-pricing': published.commit });
    expect(await w.commits()).toContain(published.commit);
    expect(await code(w.client, published.brick!)).toBe(FOUR);
    expect(await computed(w.again(), `${FORK_NAMESPACE}@${published.commit}/old`)).toBe(4);
  });

  it("is refused for the repo's own commit, without a token, for a fork that hasn't the commit the branch starts on, a branch with other commits, and GitLab", async () => {
    const ada = fork([]);
    const w = world(ada.wrap);
    await add(w.client);
    await put(w.client);
    expect(await publish(w.client, PINNED, { dryRun: true })).toEqual({ branch: '', base: FIRST, commits: [] });
    expect(await errorOf(publish(w.client, PINNED))).toMatchObject({ code: Code.FAILED_PRECONDITION });
    const made = await commit(w.client, PINNED, FORKED);
    expect(await errorOf(publish(w.client, made.brick, { token: null }))).toMatchObject({ code: Code.UNAUTHENTICATED });
    expect(await errorOf(publish(w.client, made.brick, { token: '  ' }))).toMatchObject({ code: Code.UNAUTHENTICATED });
    expect(await errorOf(publish(w.client, made.brick, { to: { host: 'github.com', path: 'Ada' } }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect(await errorOf(publish(w.client, made.brick, { to: { host: 'gitlab.com', path: 'ada/rates' } }))).toMatchObject({ code: Code.UNIMPLEMENTED });
    // The fork hasn't FIRST
    expect(await errorOf(publish(w.client, made.brick))).toMatchObject({ code: Code.FAILED_PRECONDITION, message: expect.stringMatching(/Sync the fork/) });
    expect(ada.refs).toEqual({});

    const synced = fork([FIRST]);
    const again = world(synced.wrap);
    await add(again.client);
    await put(again.client);
    const mine = await commit(again.client, PINNED, FORKED);
    synced.commits.set('9'.repeat(40), { tree: synced.commits.get(FIRST)!.tree, parent: FIRST, message: 'Theirs' });
    synced.refs['rates-pricing'] = '9'.repeat(40);
    const refused = await errorOf(publish(again.client, mine.brick));
    expect(refused).toMatchObject({ code: Code.FAILED_PRECONDITION, message: expect.stringMatching(/rates-pricing/) });
    expect(synced.refs).toEqual({ 'rates-pricing': '9'.repeat(40) });
    expect(await pinOf(again, FORK_NAMESPACE, mine.commit)).toBeUndefined();
  });
});

describe("a pinned commit, as a pinned brick's page names it", () => {
  const pricing = {
    '@type': 'mq.dagboard.Dagboard', dag: { nodes: { 1: fn(`${NAMESPACE}/fx.convert`, { x: t.float }, { '': t.float }) } }, tabs: [{ name: 'Main' }],
  };
  const pinned = (client: Client, repo: string, commit: string) => client.unary(SOURCES_PINNED_COMMIT, { repo, commit });

  it("has the tag it was pinned at, says whether it's the user's own, and is null where the workspace keeps none", async () => {
    const w = world();
    w.branches['v1.0.0'] = FIRST;
    await add(w.client, { kind: 'git', repo: 'https://github.com/Acme/Rates', ref: 'v1.0.0' });
    await w.client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket: { ...bucket, name: '_private' }, objectId: 'Pricing', object: pricing });
    expect(await pinned(w.client, 'github.com/Acme/Rates', FIRST)).toEqual({ repo: NAMESPACE, commit: FIRST, tag: 'v1.0.0' });
    const made = await w.client.unary(SOURCES_COMMIT_GIT_BRICK, {
      brick: `${NAMESPACE}@${FIRST}/fx.convert`, code: FORKED, dagboard: 'Pricing',
    }) as CommitGitBrickResponse;
    expect(await pinned(w.client, NAMESPACE, made.commit)).toEqual({ repo: NAMESPACE, commit: made.commit, local: true });
    expect(await pinned(w.client, NAMESPACE, SECOND)).toBeNull();
    expect(await errorOf(pinned(w.client, NAMESPACE, undefined as never))).toMatchObject({ code: Code.INVALID_ARGUMENT });
  });
});

describe("an environment update's check of a dagboard that pins a git library's commit", () => {
  const PINNED = `${NAMESPACE}@${FIRST}/fx.convert`;
  const ASSETS: Record<string, string> = { 'py-2026.10': 'https://app.test/pyodide/aaaa/', 'py-2026.11': 'https://app.test/pyodide/bbbb/' };

  it('runs the pinned brick on the release it checks, in hosts of its own that close with it', async () => {
    const { fetch } = github({ main: FIRST });
    // The workspace's sources' hosts answer 1, and those on py-2026.11 7, as a release that changes fx.convert would
    const sourceHosts: FakeHost[] = [];
    const checkHosts: FakeHost[] = [];
    let closedSources = 0;
    const environments: EnvironmentReleases = {
      current: async () => 'py-2026.11',
      assets: async (release) => ASSETS[release],
      use: () => {},
      hosts: () => ({
        hosts: new Map([['_root.lib/pyodide', fakeHost()]]),
        sandboxHosts: () => {
          const own = new FakeHost({ code: { [CONVERT]: answer(7) }, metadata: () => BRICK });
          checkHosts.push(own);
          return { hosts: new Map([['_root.lib/pyodide', own]]), close: () => (closedSources += 1) };
        },
        close: () => {},
      }),
    };
    const git = new GitSources({
      git: { fetch, roots: ROOTS }, library, now: () => new Date(NOW),
      hosts: () => {
        const own = fakeHost();
        sourceHosts.push(own);
        return { hosts: new Map([['_root.lib/pyodide', own]]), close: () => {} };
      },
    });
    const store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
    closing.push(() => store.close());
    await store.save({ ...ENVIRONMENT, object: { '@type': ENVIRONMENT.type, release: 'py-2026.10' } });
    const router = createRouter({ store, hosts: new Map([['_root.lib/pyodide', fakeHost()]]), library, sourceDrivers: [git], environments });
    const { port1, port2 } = new MessageChannel();
    ports.push(port1, port2);
    serve(port2, router);
    const client = new Client(port1);

    await add(client);
    const pricing = { '@type': 'mq.dagboard.Dagboard', dag: { nodes: { 1: fn(`${NAMESPACE}/fx.convert`, { x: { type: t.float, fixture: v.float(1) } }, { '': t.float }) } } };
    await client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket: { ...bucket, name: '_private' }, objectId: 'Pricing', object: pricing });
    // Saved as py-2026.10 computed it
    const saved = { '@type': 'mq.dag.DagResults', results: [{ id: 1, results: { items: [{ name: '', value: v.float(1) }] } }] };
    await client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket: { ...bucket, name: '_private', objectType: 'mq.dag.DagResults' }, objectId: 'Pricing', object: saved });
    expect(await computed(client, PINNED)).toBe(1);
    const ranBefore = sourceHosts.flatMap(({ requests }) => requests).length;

    const check = await client.unary(SOURCES_CHECK_ENVIRONMENT, { release: 'py-2026.11' }) as EnvironmentCheck;
    expect(check.dagboards).toEqual([{ id: 'Pricing', outcome: 'differs', bricks: [PINNED] }]);
    // On the check's own hosts, not the workspace's sources', which closed with the check
    expect(checkHosts.flatMap(({ requests }) => requests).some(({ method }) => method === 'computeTmpFn')).toBe(true);
    expect(sourceHosts.flatMap(({ requests }) => requests).length).toBe(ranBefore);
    expect(closedSources).toBe(checkHosts.length);
  });
});

describe("a git library's update across the workspace", () => {
  const at = (commit: string, path = 'fx.convert') => `${NAMESPACE}@${commit}/${path}`;
  // A dagboard of the workspace whose nodes take x = 1
  const dagboardUsing = (...ids: string[]) => ({
    '@type': 'mq.dagboard.Dagboard',
    dag: { nodes: Object.fromEntries(ids.map((id, i) => [i + 1, fn(id, { x: { type: t.float, fixture: v.float(1) } }, { '': t.float })])) },
    tabs: [{ name: 'Main' }],
  });
  const put = (client: Client, objectId: string, object: object, objectType = 'mq.dagboard.Dagboard') =>
    client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket: { ...bucket, name: '_private', objectType }, objectId, object });
  // Its saved results, each node's output `n`, saved after the dagboard, whose save drops them
  const saveResults = (client: Client, objectId: string, ...outputs: number[]) => put(client, objectId, {
    '@type': 'mq.dag.DagResults', results: outputs.map((n, i) => ({ id: i + 1, results: { items: [{ name: '', value: v.float(n) }] } })),
  }, 'mq.dag.DagResults');
  const functionIds = async (client: Client, objectId: string) => {
    const { object } = await client.unary('mq.object_store.SimpleObjectStore/GetObject', {
      objectRef: { bucket: { ...bucket, name: '_private' }, ref: { objectId } },
    }) as { object: { dag: { nodes: Record<string, { function: { functionId: string } }> } } };
    return Object.values(object.dag.nodes).map((node) => node.function.functionId);
  };
  const check = (client: Client, to: string, repo = 'github.com/Acme/Rates') =>
    client.unary(SOURCES_CHECK_LIBRARY_UPDATE, { repo, to }) as Promise<LibraryUpdateCheck>;
  const apply = (client: Client, to: string, dagboards: string[]) =>
    client.unary(SOURCES_APPLY_LIBRARY_UPDATE, { repo: NAMESPACE, to, dagboards }) as Promise<LibraryUpdateResult>;

  // The workspace runs the library at FIRST: Pricing, with its results saved, Sketch, with none,
  // Legacy, which uses old too, and Forked, at the user's own commit only
  async function workspace(): Promise<World> {
    const w = world();
    await add(w.client);
    await put(w.client, 'Pricing', dagboardUsing(at(FIRST)));
    await saveResults(w.client, 'Pricing', 1);
    await put(w.client, 'Sketch', dagboardUsing(at(FIRST)));
    await put(w.client, 'Legacy', dagboardUsing(at(FIRST), at(FIRST, 'old')));
    const LOCAL = 'c'.repeat(40);
    const local = pinnedKey(NAMESPACE, LOCAL);
    await w.store.save({ type: local.type, id: local.id, object: pinObject({ repo: NAMESPACE, commit: LOCAL, local: true, kept: NOW, trusted: NOW }) });
    await put(w.client, 'Forked', dagboardUsing(at(LOCAL)));
    return w;
  }

  it('checks each dagboard that uses it at another commit: the same API and results pass, a brick removed needs a choice', async () => {
    const w = await workspace();
    await w.client.unary(SOURCES_TRUST_GIT_VERSION, { repo: NAMESPACE, commit: PATCHED });
    const checked = await check(w.client, PATCHED);
    expect(checked).toEqual({
      repo: NAMESPACE, to: PATCHED,
      dagboards: [
        { id: 'Legacy', from: [FIRST], outcome: 'api', bricks: ['old'] },
        // Beside its saved results
        { id: 'Pricing', from: [FIRST], outcome: 'passes' },
        // Beside what it computes at FIRST, with no results saved
        { id: 'Sketch', from: [FIRST], outcome: 'passes' },
      ],
    });
    // Nothing moved
    expect(await functionIds(w.client, 'Pricing')).toEqual([at(FIRST)]);
  });

  it('leaves out the dagboards the check is told to, as one open in edit mode, and refuses an except that names none', async () => {
    const w = await workspace();
    await w.client.unary(SOURCES_TRUST_GIT_VERSION, { repo: NAMESPACE, commit: PATCHED });
    const checked = await w.client.unary(SOURCES_CHECK_LIBRARY_UPDATE, { repo: NAMESPACE, to: PATCHED, except: ['Pricing', 'Gone'] }) as LibraryUpdateCheck;
    expect(checked.dagboards.map(({ id }) => id)).toEqual(['Legacy', 'Sketch']);
    expect(await errorOf(w.client.unary(SOURCES_CHECK_LIBRARY_UPDATE, { repo: NAMESPACE, to: PATCHED, except: 'Pricing' }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
  });

  it('says which bricks give other results at the new commit', async () => {
    const w = await workspace();
    await w.client.unary(SOURCES_TRUST_GIT_VERSION, { repo: NAMESPACE, commit: SECOND });
    const checked = await check(w.client, SECOND);
    // fx.convert computes 2 at SECOND, and 1 at FIRST
    expect(checked.dagboards).toEqual([
      { id: 'Legacy', from: [FIRST], outcome: 'api', bricks: ['old'] },
      { id: 'Pricing', from: [FIRST], outcome: 'differs', bricks: [at(FIRST)] },
      { id: 'Sketch', from: [FIRST], outcome: 'differs', bricks: [at(FIRST)] },
    ]);
  });

  it('moves the dagboards the user confirms, with their saved results, and leaves the others and the user\'s own commits', async () => {
    const w = await workspace();
    await w.client.unary(SOURCES_TRUST_GIT_VERSION, { repo: NAMESPACE, commit: PATCHED });
    expect(await apply(w.client, PATCHED, ['Pricing', 'Sketch', 'Sketch', 'Gone', 'Forked'])).toEqual({ repo: NAMESPACE, to: PATCHED, updated: ['Pricing', 'Sketch'] });
    expect(await functionIds(w.client, 'Pricing')).toEqual([at(PATCHED)]);
    expect(await functionIds(w.client, 'Sketch')).toEqual([at(PATCHED)]);
    expect(await functionIds(w.client, 'Legacy')).toEqual([at(FIRST), at(FIRST, 'old')]);
    expect(await functionIds(w.client, 'Forked')).toEqual([at('c'.repeat(40))]);
    // Its saved results stay
    expect(await w.store.get('mq.dag.DagResults', 'Pricing')).toMatchObject({ object: { results: [{ id: 1 }] } });
    expect(await computed(w.client, at(PATCHED))).toBe(1);
    // The check now names only the dagboard left behind
    expect((await check(w.client, PATCHED)).dagboards.map(({ id }) => id)).toEqual(['Legacy']);
  });

  it("refuses a commit the user hasn't reviewed and trusted, one the workspace doesn't keep, and a name that isn't a commit's", async () => {
    const w = await workspace();
    const untrusted = pinnedKey(NAMESPACE, SECOND);
    await w.store.save({ type: untrusted.type, id: untrusted.id, object: pinObject({ repo: NAMESPACE, commit: SECOND, kept: NOW }) });
    expect(infoOf(await errorOf(check(w.client, SECOND)))).toMatchObject({ reason: UNTRUSTED_SOURCE });
    expect(await errorOf(apply(w.client, SECOND, ['Pricing']))).toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(await errorOf(check(w.client, PATCHED))).toMatchObject({ code: Code.FAILED_PRECONDITION, message: expect.stringContaining('trust it first') });
    expect(await errorOf(check(w.client, 'main'))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect(await errorOf(w.client.unary(SOURCES_CHECK_LIBRARY_UPDATE, { repo: NAMESPACE, to: FIRST, forks: ['main'] }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect(await errorOf(w.client.unary(SOURCES_CHECK_LIBRARY_UPDATE, { repo: NAMESPACE, to: FIRST, forks: 'main' }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect(await errorOf(w.client.unary(SOURCES_APPLY_LIBRARY_UPDATE, { repo: NAMESPACE, to: PATCHED, dagboards: 'Pricing' }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect(await functionIds(w.client, 'Pricing')).toEqual([at(FIRST)]);
  });
});

describe("the workspace's lock's history, and a rollback to one of its states", () => {
  const at = (commit: string, path = 'fx.convert') => `${NAMESPACE}@${commit}/${path}`;
  // A dagboard of the workspace whose nodes take x = 1
  const dagboardUsing = (...ids: string[]) => ({
    '@type': 'mq.dagboard.Dagboard',
    dag: { nodes: Object.fromEntries(ids.map((id, i) => [i + 1, fn(id, { x: { type: t.float, fixture: v.float(1) } }, { '': t.float })])) },
    tabs: [{ name: 'Main' }],
  });
  const dagboards = { ...bucket, name: '_private', objectType: 'mq.dagboard.Dagboard' };
  const put = (client: Client, objectId: string, object: object) => client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket: dagboards, objectId, object });
  const remove = (client: Client, objectId: string) => client.unary('mq.object_store.SimpleObjectStore/DeleteObject', { bucket: dagboards, ref: { objectId } });
  const functionIds = async (client: Client, objectId: string) => {
    const { object } = await client.unary('mq.object_store.SimpleObjectStore/GetObject', {
      objectRef: { bucket: { ...bucket, name: '_private' }, ref: { objectId } },
    }) as { object: { dag: { nodes: Record<string, { function: { functionId: string } }> } } };
    return Object.values(object.dag.nodes).map((node) => node.function.functionId);
  };
  const history = async (client: Client) => (await client.unary(SOURCES_LOCK_HISTORY, {}) as LockHistory).versions;
  const rollBack = (client: Client, version: string) => client.unary(SOURCES_ROLL_BACK_LOCK, { version }) as Promise<LockRollback>;
  // The library's update, as Settings' Sources runs it: the check, then the dagboards that pass
  const update = async (client: Client, to: string) => {
    const checked = await client.unary(SOURCES_CHECK_LIBRARY_UPDATE, { repo: NAMESPACE, to }) as LibraryUpdateCheck;
    const passed = checked.dagboards.filter(({ outcome }) => outcome === 'passes').map(({ id }) => id);
    return client.unary(SOURCES_APPLY_LIBRARY_UPDATE, { repo: NAMESPACE, to, dagboards: passed }) as Promise<LibraryUpdateResult>;
  };

  // The workspace runs the library at FIRST: Pricing and Sketch, and Forked, at the user's own commit only
  async function workspace(): Promise<World> {
    const w = world();
    await add(w.client);
    await put(w.client, 'Pricing', dagboardUsing(at(FIRST)));
    await put(w.client, 'Sketch', dagboardUsing(at(FIRST)));
    const local = pinnedKey(NAMESPACE, LOCAL);
    await w.store.save({ type: local.type, id: local.id, object: pinObject({ repo: NAMESPACE, commit: LOCAL, local: true, kept: NOW, trusted: NOW }) });
    await put(w.client, 'Forked', dagboardUsing(at(LOCAL)));
    return w;
  }
  const LOCAL = 'c'.repeat(40);

  it("lists the lock's states, the newest first, each once, with the one it's in now, and the user's own commits apart, as its forks", async () => {
    const w = await workspace();
    const [first, earlier] = await history(w.client);
    expect(await history(w.client)).toEqual([
      { id: first!.id, at: expect.any(String), current: true, libraries: [{ repo: NAMESPACE, commit: FIRST }], forks: [{ repo: NAMESPACE, commit: LOCAL }] },
      // Before Forked was saved at the user's own commit
      { id: earlier!.id, at: expect.any(String), libraries: [{ repo: NAMESPACE, commit: FIRST }] },
    ]);
    await w.client.unary(SOURCES_TRUST_GIT_VERSION, { repo: NAMESPACE, commit: PATCHED });
    expect((await update(w.client, PATCHED)).updated).toEqual(['Pricing', 'Sketch']);
    const versions = await history(w.client);
    expect(versions.map(({ libraries, forks = [], current }) => ({ commits: [...libraries, ...forks].map(({ commit }) => commit), current }))).toEqual([
      { commits: [PATCHED, LOCAL], current: true }, { commits: [FIRST, LOCAL], current: undefined }, { commits: [FIRST], current: undefined },
    ]);
    // A state keeps its id as it moves in the history
    expect(versions[1]!.id).toBe(first!.id);
  });

  it('records the state a dagboard saved at another commit, or deleted, leaves, and the one it comes to', async () => {
    const w = await workspace();
    await w.client.unary(SOURCES_TRUST_GIT_VERSION, { repo: NAMESPACE, commit: SECOND });
    await put(w.client, 'Newer', dagboardUsing(at(SECOND)));
    const commits = async () => (await history(w.client)).map(({ libraries, forks = [] }) => [...libraries, ...forks].map(({ commit }) => commit));
    expect(await commits()).toEqual([[FIRST, SECOND, LOCAL], [FIRST, LOCAL], [FIRST]]);
    await remove(w.client, 'Newer');
    expect(await commits()).toEqual([[FIRST, LOCAL], [FIRST, SECOND, LOCAL], [FIRST]]);
  });

  it("rolls back: keeps the state's commits again, trusted, and the update moves the dagboards that pass back to them", async () => {
    const w = await workspace();
    const [before] = await history(w.client);
    await w.client.unary(SOURCES_TRUST_GIT_VERSION, { repo: NAMESPACE, commit: PATCHED });
    await update(w.client, PATCHED);
    // The workspace dropped FIRST, as it does an hour after no dagboard pins it
    await w.store.write({ delete: [pinnedKey(NAMESPACE, FIRST)] });
    const [after] = await history(w.client);
    expect(await rollBack(w.client, before!.id)).toEqual({ version: before!.id, libraries: [{ repo: NAMESPACE, to: FIRST }] });
    expect(await w.store.get(pinnedKey(NAMESPACE, FIRST).type, pinnedKey(NAMESPACE, FIRST).id)).toMatchObject({ object: { commit: FIRST, trusted: expect.any(String) } });
    expect(await update(w.client, FIRST)).toEqual({ repo: NAMESPACE, to: FIRST, updated: ['Pricing', 'Sketch'] });
    expect(await functionIds(w.client, 'Pricing')).toEqual([at(FIRST)]);
    expect(await functionIds(w.client, 'Forked')).toEqual([at(LOCAL)]);
    expect(await computed(w.client, at(FIRST))).toBe(1);
    // The lock is back in the earlier state, and the rollback can be undone
    expect((await history(w.client)).slice(0, 2).map(({ id, current }) => ({ id, current }))).toEqual([{ id: before!.id, current: true }, { id: after!.id, current: undefined }]);
    // The state it's in names nothing to move
    expect(await rollBack(w.client, before!.id)).toEqual({ version: before!.id, libraries: [] });
  });

  it("keeps a commit recorded untrusted untrusted, so the update refuses it, and refuses a state the history doesn't have", async () => {
    const w = await workspace();
    const untrusted = pinnedKey(NAMESPACE, SECOND);
    // Kept after FIRST, so a rollback to a state with both goes to it
    await w.store.save({ type: untrusted.type, id: untrusted.id, object: pinObject({ repo: NAMESPACE, commit: SECOND, kept: '2099-01-01T00:00:00.000Z' }) });
    // A dagboard brought in at SECOND, which the user hasn't trusted
    await put(w.client, 'Brought', dagboardUsing(at(SECOND)));
    await remove(w.client, 'Brought');
    const [, withSecond] = await history(w.client);
    expect(withSecond!.libraries.map(({ commit }) => commit)).toEqual([FIRST, SECOND]);
    await w.store.write({ delete: [untrusted] });
    expect(await rollBack(w.client, withSecond!.id)).toEqual({ version: withSecond!.id, libraries: [{ repo: NAMESPACE, to: SECOND }] });
    expect((await w.store.get(untrusted.type, untrusted.id)).object).not.toHaveProperty('trusted');
    expect(infoOf(await errorOf(w.client.unary(SOURCES_CHECK_LIBRARY_UPDATE, { repo: NAMESPACE, to: SECOND })))).toMatchObject({ reason: UNTRUSTED_SOURCE });
    expect(await errorOf(rollBack(w.client, 'f'.repeat(16)))).toMatchObject({ code: Code.NOT_FOUND });
  });
});

describe("the user's fork of a git library, which replaces it across the workspace", () => {
  const at = (commit: string, path = 'fx.convert') => `${NAMESPACE}@${commit}/${path}`;
  // A dagboard of the workspace whose nodes take x = 1
  const dagboardUsing = (...ids: string[]) => ({
    '@type': 'mq.dagboard.Dagboard',
    dag: { nodes: Object.fromEntries(ids.map((id, i) => [i + 1, fn(id, { x: { type: t.float, fixture: v.float(1) } }, { '': t.float })])) },
    tabs: [{ name: 'Main' }],
  });
  const put = (client: Client, objectId: string, object: object, objectType = 'mq.dagboard.Dagboard') =>
    client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket: { ...bucket, name: '_private', objectType }, objectId, object });
  const saveResults = (client: Client, objectId: string, ...outputs: number[]) => put(client, objectId, {
    '@type': 'mq.dag.DagResults', results: outputs.map((n, i) => ({ id: i + 1, results: { items: [{ name: '', value: v.float(n) }] } })),
  }, 'mq.dag.DagResults');
  const functionIds = async (client: Client, objectId: string) => {
    const { object } = await client.unary('mq.object_store.SimpleObjectStore/GetObject', {
      objectRef: { bucket: { ...bucket, name: '_private' }, ref: { objectId } },
    }) as { object: { dag: { nodes: Record<string, { function: { functionId: string } }> } } };
    return Object.values(object.dag.nodes).map((node) => node.function.functionId);
  };
  const fork = (client: Client, brick: string, code: string) =>
    client.unary(SOURCES_COMMIT_GIT_BRICK, { brick, code, dagboard: 'Mine' }) as Promise<CommitGitBrickResponse>;
  // The library's update, as the app runs it once the user makes a fork, from the dagboard open in
  // edit mode: the check, then the dagboards that pass
  const update = async (client: Client, request: { to: string; except?: string[]; forks?: string[] }) => {
    const checked = await client.unary(SOURCES_CHECK_LIBRARY_UPDATE, { repo: NAMESPACE, ...request }) as LibraryUpdateCheck;
    const passed = checked.dagboards.filter(({ outcome }) => outcome === 'passes').map(({ id }) => id);
    const applied = await client.unary(SOURCES_APPLY_LIBRARY_UPDATE, {
      repo: NAMESPACE, to: request.to, dagboards: passed, ...(request.forks !== undefined && { forks: request.forks }),
    }) as LibraryUpdateResult;
    return { checked: checked.dagboards, updated: applied.updated };
  };
  const LOCAL = 'c'.repeat(40);

  // The workspace runs the library at FIRST: Mine, open in edit mode, where the user forks old;
  // Pricing, with its results saved, and Sketch, with none, which use fx.convert alone; Legacy,
  // which uses old too; and Forked, at another fork of the user's
  async function workspace(): Promise<World> {
    const w = world();
    await add(w.client);
    await put(w.client, 'Mine', dagboardUsing(at(FIRST, 'old')));
    await put(w.client, 'Pricing', dagboardUsing(at(FIRST)));
    await saveResults(w.client, 'Pricing', 1);
    await put(w.client, 'Sketch', dagboardUsing(at(FIRST)));
    await put(w.client, 'Legacy', dagboardUsing(at(FIRST), at(FIRST, 'old')));
    const local = pinnedKey(NAMESPACE, LOCAL);
    await w.store.save({ type: local.type, id: local.id, object: pinObject({ repo: NAMESPACE, commit: LOCAL, local: true, kept: NOW, trusted: NOW }) });
    await put(w.client, 'Forked', dagboardUsing(at(LOCAL)));
    return w;
  }

  it('moves the dagboards that pass at the fork to it, leaves the one that needs a choice, and carries them on as the fork grows', async () => {
    const w = await workspace();
    // old computes 5 at the fork, and 4 before it
    const made = await fork(w.client, at(FIRST, 'old'), FORKED);
    const forked = await update(w.client, { to: made.commit, except: ['Mine'] });
    expect(forked.checked).toEqual([
      { id: 'Legacy', from: [FIRST], outcome: 'differs', bricks: [at(FIRST, 'old')] },
      { id: 'Pricing', from: [FIRST], outcome: 'passes' },
      { id: 'Sketch', from: [FIRST], outcome: 'passes' },
    ]);
    expect(forked.updated).toEqual(['Pricing', 'Sketch']);
    expect(await functionIds(w.client, 'Pricing')).toEqual([at(made.commit)]);
    expect(await functionIds(w.client, 'Sketch')).toEqual([at(made.commit)]);
    expect(await functionIds(w.client, 'Legacy')).toEqual([at(FIRST), at(FIRST, 'old')]);
    expect(await functionIds(w.client, 'Forked')).toEqual([at(LOCAL)]);
    // Its saved results stay, which the check found the same
    expect(await w.store.get('mq.dag.DagResults', 'Pricing')).toMatchObject({ object: { results: [{ id: 1 }] } });

    // A later commit on the fork, which gives old back its code, moves the fork's dagboards on,
    // and the one that needed a choice passes now
    const again = await fork(w.client, at(made.commit, 'old'), OLD);
    const grown = await update(w.client, { to: again.commit, except: ['Mine'] });
    expect(grown.checked).toEqual([
      { id: 'Legacy', from: [FIRST], outcome: 'passes' },
      { id: 'Pricing', from: [made.commit], outcome: 'passes' },
      { id: 'Sketch', from: [made.commit], outcome: 'passes' },
    ]);
    expect(grown.updated).toEqual(['Legacy', 'Pricing', 'Sketch']);
    expect(await functionIds(w.client, 'Legacy')).toEqual([at(again.commit), at(again.commit, 'old')]);
    expect(await functionIds(w.client, 'Forked')).toEqual([at(LOCAL)]);
    expect(await computed(w.client, at(again.commit, 'old'))).toBe(4);
  });

  it("is a state of the lock's history, which a rollback undoes, moving the fork's dagboards back to the library's commit", async () => {
    const w = await workspace();
    const history = async () => (await w.client.unary(SOURCES_LOCK_HISTORY, {}) as LockHistory).versions;
    const [before] = await history();
    const made = await fork(w.client, at(FIRST, 'old'), FORKED);
    await update(w.client, { to: made.commit, except: ['Mine'] });
    const [after] = await history();
    expect(after).toMatchObject({
      current: true, libraries: [{ repo: NAMESPACE, commit: FIRST }],
      forks: [{ repo: NAMESPACE, commit: made.commit }, { repo: NAMESPACE, commit: LOCAL }].sort((a, b) => (a.commit < b.commit ? -1 : 1)),
    });
    expect(after!.id).not.toBe(before!.id);

    const rolled = await w.client.unary(SOURCES_ROLL_BACK_LOCK, { version: before!.id }) as LockRollback;
    // The fork the state didn't have is moved off; the one it had stays
    expect(rolled).toEqual({ version: before!.id, libraries: [{ repo: NAMESPACE, to: FIRST, forks: [made.commit] }] });
    const back = await update(w.client, { to: FIRST, forks: rolled.libraries[0]!.forks! });
    expect(back.checked).toEqual([
      { id: 'Pricing', from: [made.commit], outcome: 'passes' },
      { id: 'Sketch', from: [made.commit], outcome: 'passes' },
    ]);
    expect(back.updated).toEqual(['Pricing', 'Sketch']);
    expect(await functionIds(w.client, 'Pricing')).toEqual([at(FIRST)]);
    expect(await functionIds(w.client, 'Forked')).toEqual([at(LOCAL)]);
    expect((await history()).find(({ current }) => current)?.id).toBe(before!.id);
    // Without forks, an update to the library's commit leaves the fork's dagboards as they are
    await update(w.client, { to: made.commit, except: ['Mine'] });
    expect((await update(w.client, { to: FIRST })).updated).toEqual([]);
    expect(await functionIds(w.client, 'Pricing')).toEqual([at(made.commit)]);
  });
});

describe('a dagboard brought into the workspace at another version of a git library', () => {
  const at = (commit: string, path = 'fx.convert') => `${NAMESPACE}@${commit}/${path}`;
  // A dagboard whose nodes take x = 1
  const dagboardUsing = (...ids: string[]) => ({
    '@type': 'mq.dagboard.Dagboard',
    dag: { nodes: Object.fromEntries(ids.map((id, i) => [i + 1, fn(id, { x: { type: t.float, fixture: v.float(1) } }, { '': t.float })])) },
    tabs: [{ name: 'Main' }],
  });
  const put = (client: Client, name: string, objectId: string, object: object, objectType = 'mq.dagboard.Dagboard') =>
    client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket: { ...bucket, name, objectType }, objectId, object });
  // Its saved results, each node's output `n`, saved after the dagboard, whose save drops them
  const saveResults = (client: Client, name: string, objectId: string, ...outputs: number[]) => put(client, name, objectId, {
    '@type': 'mq.dag.DagResults', results: outputs.map((n, i) => ({ id: i + 1, results: { items: [{ name: '', value: v.float(n) }] } })),
  }, 'mq.dag.DagResults');
  const functionIds = async (client: Client, name: string, objectId: string) => {
    const { object } = await client.unary('mq.object_store.SimpleObjectStore/GetObject', {
      objectRef: { bucket: { ...bucket, name }, ref: { objectId } },
    }) as { object: { dag: { nodes: Record<string, { function: { functionId: string } }> } } };
    return Object.values(object.dag.nodes).map((node) => node.function.functionId);
  };
  const copy = (client: Client, id: string, request: object = {}) =>
    client.unary(SOURCES_COPY_DAGBOARD, { from: 'models', id, to: 'workspace', ...request }) as Promise<CopyDagboardResponse>;

  // The workspace runs the library at PATCHED, in Pricing, with its results saved, and Models, a
  // folder source, has Hedging, built at FIRST, whose fx.convert computes as at PATCHED, with its
  // results, and Legacy, which uses old too, which PATCHED removed
  async function workspace(): Promise<World> {
    const w = world();
    await add(w.client);
    await w.client.unary(SOURCES_TRUST_GIT_VERSION, { repo: NAMESPACE, commit: PATCHED, tag: 'v1.1.1' });
    await put(w.client, '_private', 'Pricing', dagboardUsing(at(PATCHED)));
    await saveResults(w.client, '_private', 'Pricing', 1);
    w.folders.place('Models', { library: 'models' });
    await add(w.client, { kind: 'folder', folder: handle('Models') });
    await put(w.client, 'models', 'Hedging', dagboardUsing(at(FIRST)));
    await saveResults(w.client, 'models', 'Hedging', 1);
    await put(w.client, 'models', 'Legacy', dagboardUsing(at(FIRST), at(FIRST, 'old')));
    return w;
  }

  it("runs the workspace's version where it passes the check there, silently, with the results it carries", async () => {
    const w = await workspace();
    expect(await copy(w.client, 'Hedging', { align: true })).toEqual({ id: 'Hedging', pinned: [], data: [] });
    expect(await functionIds(w.client, '_private', 'Hedging')).toEqual([at(PATCHED)]);
    expect(await w.store.get('mq.dag.DagResults', 'Hedging')).toMatchObject({ object: { results: [{ id: 1 }] } });
    // Its source's stays as built
    expect(await functionIds(w.client, 'models', 'Hedging')).toEqual([at(FIRST)]);
  });

  it("keeps the version it was built with without align, and in a dry run", async () => {
    const w = await workspace();
    expect(await copy(w.client, 'Legacy', { align: true, dryRun: true })).toEqual({ id: 'Legacy', pinned: [], data: [] });
    await copy(w.client, 'Hedging');
    expect(await functionIds(w.client, '_private', 'Hedging')).toEqual([at(FIRST)]);
  });

  it("copies nothing where it fails the check there, and names the library, both versions and why, for the user's choice", async () => {
    const w = await workspace();
    expect(await copy(w.client, 'Legacy', { align: true })).toEqual({
      id: 'Legacy', pinned: [], data: [],
      choices: [{ repo: NAMESPACE, workspace: PATCHED, workspaceTag: 'v1.1.1', dagboard: FIRST, outcome: 'api', bricks: ['old'] }],
    });
    expect(await errorOf(functionIds(w.client, '_private', 'Legacy'))).toMatchObject({ code: Code.NOT_FOUND });
  });

  it("is copied as built where the user updates the workspace to its version, which moves the other dagboards that pass", async () => {
    const w = await workspace();
    await copy(w.client, 'Legacy', { align: true });
    await copy(w.client, 'Legacy');
    expect(await functionIds(w.client, '_private', 'Legacy')).toEqual([at(FIRST), at(FIRST, 'old')]);
    const checked = await w.client.unary(SOURCES_CHECK_LIBRARY_UPDATE, { repo: NAMESPACE, to: FIRST }) as LibraryUpdateCheck;
    expect(checked.dagboards).toEqual([{ id: 'Pricing', from: [PATCHED], outcome: 'passes' }]);
    expect(await w.client.unary(SOURCES_APPLY_LIBRARY_UPDATE, { repo: NAMESPACE, to: FIRST, dagboards: ['Pricing'] })).toEqual({
      repo: NAMESPACE, to: FIRST, updated: ['Pricing'],
    });
    expect(await functionIds(w.client, '_private', 'Pricing')).toEqual([at(FIRST)]);
    // The workspace runs one version again, so the next dagboard brought in at it passes as it is
    await copy(w.client, 'Hedging', { align: true });
    expect(await functionIds(w.client, '_private', 'Hedging')).toEqual([at(FIRST)]);
  });

  it('stays in its source, running as built, where the user leaves it there', async () => {
    const w = await workspace();
    await copy(w.client, 'Legacy', { align: true });
    expect(await functionIds(w.client, 'models', 'Legacy')).toEqual([at(FIRST), at(FIRST, 'old')]);
    expect(await functionIds(w.client, '_private', 'Pricing')).toEqual([at(PATCHED)]);
    expect(await computed(w.client, at(FIRST, 'old'))).toBe(4);
  });
});

describe('a workspace dagboard that pins two commits of one git library', () => {
  const at = (commit: string, path = 'fx.convert') => `${NAMESPACE}@${commit}/${path}`;
  const dagboardUsing = (...ids: string[]) => ({
    '@type': 'mq.dagboard.Dagboard',
    dag: { nodes: Object.fromEntries(ids.map((id, i) => [i + 1, fn(id, { x: { type: t.float, fixture: v.float(1) } }, { '': t.float })])) },
    tabs: [{ name: 'Main' }],
  });
  const put = (client: Client, objectId: string, object: object) =>
    client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket: { ...bucket, name: '_private' }, objectId, object });
  const functionIds = async (client: Client, objectId: string) => {
    const { object } = await client.unary('mq.object_store.SimpleObjectStore/GetObject', {
      objectRef: { bucket: { ...bucket, name: '_private' }, ref: { objectId } },
    }) as { object: { dag: { nodes: Record<string, { function: { functionId: string } }> } } };
    return Object.values(object.dag.nodes).map((node) => node.function.functionId);
  };
  // PATCHED, trusted, kept after the source's FIRST
  async function trusted(): Promise<World> {
    const w = world();
    await add(w.client);
    await w.client.unary(SOURCES_TRUST_GIT_VERSION, { repo: NAMESPACE, commit: PATCHED });
    const key = pinnedKey(NAMESPACE, PATCHED);
    await w.store.save({ type: key.type, id: key.id, object: pinObject({ repo: NAMESPACE, commit: PATCHED, kept: '2099-01-01T00:00:00.000Z', trusted: NOW }) });
    return w;
  }

  it("is aligned on the workspace's commit as it's saved, where it passes the check there", async () => {
    const w = await trusted();
    await put(w.client, 'Pricing', dagboardUsing(at(FIRST)));
    await put(w.client, 'Mixed', dagboardUsing(at(FIRST), at(PATCHED)));
    expect(await functionIds(w.client, 'Mixed')).toEqual([at(FIRST), at(FIRST)]);
  });

  it('is aligned on the commit of its own kept last where no other dagboard uses the library', async () => {
    const w = await trusted();
    await put(w.client, 'Mixed', dagboardUsing(at(FIRST), at(PATCHED)));
    expect(await functionIds(w.client, 'Mixed')).toEqual([at(PATCHED), at(PATCHED)]);
  });

  it('is saved as it is where the check fails, and a dagboard at one other commit is never checked on save', async () => {
    const w = await trusted();
    await w.client.unary(SOURCES_TRUST_GIT_VERSION, { repo: NAMESPACE, commit: SECOND });
    await put(w.client, 'Pricing', dagboardUsing(at(PATCHED)));
    // fx.convert computes 2 at SECOND, and 1 at PATCHED
    await put(w.client, 'Mixed', dagboardUsing(at(SECOND), at(PATCHED)));
    expect(await functionIds(w.client, 'Mixed')).toEqual([at(SECOND), at(PATCHED)]);
    // old is at FIRST alone, which PATCHED removed
    await put(w.client, 'Legacy', dagboardUsing(at(FIRST), at(PATCHED), at(FIRST, 'old')));
    expect(await functionIds(w.client, 'Legacy')).toEqual([at(FIRST), at(PATCHED), at(FIRST, 'old')]);
    const requests = w.sourceHosts.reduce((count, host) => count + host.requests.length, 0);
    await put(w.client, 'Single', dagboardUsing(at(SECOND)));
    expect(await functionIds(w.client, 'Single')).toEqual([at(SECOND)]);
    expect(w.sourceHosts.reduce((count, host) => count + host.requests.length, 0)).toBe(requests);
  });
});

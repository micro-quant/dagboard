// Bundle format 2, the repo layout, on its own, with no store: the names a dagboard's title and a
// brick's module path give, which modules are bricks, pyproject.toml's library and its renaming,
// .gitignore, the lock, the files a reader refuses, a zip of the folder under one top folder,
// writing and reading a repo, and its README, with its link to open the repo in the app once the
// repo the user pushes it to is known, and no dagboard in it.

import { create, fromJson, toJson, type JsonObject } from '@bufbuild/protobuf';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { DagResultsSchema } from '@microquant/contracts/shared/dag';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import { FunctionMetadataSchema } from '@microquant/contracts/shared/faasd';
import { RuntimeDescriptorSchema } from '@microquant/contracts/shared/runtime';
import { AppearanceSchema, UserSettingsSchema } from '@microquant/contracts/shared/settings';
import { describe, expect, it } from 'vitest';
import {
  brickOfPath, dgbFile, dgbPath, earlierReadmeTexts, fromTopFolder, gitignoreText, initPaths, isBrickFile, isLibraryName, isRepo, lockFile, metadataFile, modulePath,
  peekRepo, pyprojectText, readDgbFile, readmeText, readLock, readMetadataFile, readPyproject, readRepo, readSettingFile, readSnapshotFile, repoBrickIds, REPO_FORMAT,
  settingFile, sharedSettings, snapshotFile, titleFileName, titleOf, withDeviceSettings, withLibraryName, writeRepo, type RepoContents,
} from '../../src/bundles/repo.ts';
import { format4Of } from '../format4.ts';
import { PYODIDE, PYODIDE_ID, R_ID } from './fixtures.ts';

const encode = (value: string) => new TextEncoder().encode(value);
const decode = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);
const json = (value: unknown) => encode(JSON.stringify(value));

async function rejection(call: () => unknown): Promise<RpcError> {
  const err = await Promise.resolve().then(call).then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(RpcError);
  return err as RpcError;
}

const DOUBLE = 'def handle(x: float) -> float:\n    return 2 * x\n';
const metadata = (doc: string) => fromJson(FunctionMetadataSchema, { doc, runtimeEnvId: PYODIDE_ID });

describe('a title\'s file name', () => {
  it('keeps printable ASCII, and percent-encodes %, what Windows refuses in a name, and every other byte', () => {
    expect(titleFileName('Market Movers')).toBe('Market Movers');
    expect(titleFileName("it's (1) ~ok~")).toBe("it's (1) ~ok~");
    expect(titleFileName('100%')).toBe('100%25');
    expect(titleFileName('a/b\\c:d*e?f"g<h>i|j')).toBe('a%2Fb%5Cc%3Ad%2Ae%3Ff%22g%3Ch%3Ei%7Cj');
    expect(titleFileName('tab\there\x7f')).toBe('tab%09here%7F');
    // Non-ASCII is encoded, so no file system normalizes it
    expect(titleFileName('Ünï 📈')).toBe('%C3%9Cn%C3%AF %F0%9F%93%88');
  });

  it('encodes a leading ., and a trailing . or space, which file systems hide or drop', () => {
    expect(titleFileName('.hidden')).toBe('%2Ehidden');
    expect(titleFileName('end.')).toBe('end%2E');
    expect(titleFileName('end ')).toBe('end%20');
    expect(titleFileName('a.b c')).toBe('a.b c');
  });

  it("encodes the first letter of a name Windows keeps for a device, with or without an extension", () => {
    expect(titleFileName('con')).toBe('%63on');
    expect(titleFileName('CON.txt')).toBe('%43ON.txt');
    expect(titleFileName('com1')).toBe('%63om1');
    expect(titleFileName('lpt9.x')).toBe('%6Cpt9.x');
    expect(titleFileName('Aux')).toBe('%41ux');
    // Names that only start like one are kept
    expect(titleFileName('console')).toBe('console');
    expect(titleFileName('com10')).toBe('com10');
  });

  it('differs for different titles, and gives the title back from each of its files', () => {
    const titles = ['a b', 'a%20b', 'a%b', 'a/b', 'a%2Fb', '.a', '%2Ea', 'con', '%63on', 'Ünï', 'end.', 'end%2E'];
    expect(new Set(titles.map(titleFileName)).size).toBe(titles.length);
    for (const title of titles) {
      expect(titleOf(dgbPath(title))).toBe(title);
      expect(titleOf(snapshotFile(title, create(DagResultsSchema), true).path)).toBe(title);
      expect(titleOf(snapshotFile(title, create(DagResultsSchema), false).path)).toBe(title);
    }
    expect(dgbPath('Market Movers')).toBe('dagboards/Market Movers.dgb');
    // A name no title gives is no dagboard's
    expect(titleOf('dagboards/a%2fb.dgb')).toBeUndefined();
    expect(titleOf('dagboards/.dgb')).toBeUndefined();
    expect(titleOf('dagboards/sub/a.dgb')).toBeUndefined();
    expect(titleOf('dagboards/%E0.dgb')).toBeUndefined();
  });
});

describe('a brick\'s module path', () => {
  it('has its dotted parts as folders, as file names keep them', () => {
    expect(modulePath('double')).toBe('double');
    expect(modulePath('txt.uppercase')).toBe('txt/uppercase');
    expect(modulePath('my brick')).toBe('my%20brick');
  });

  it('gives the brick back from its path, and no brick from a path no name gives', () => {
    for (const name of ['double', 'txt.uppercase', 'a.b.c', 'my brick', 'x-y', 'Ünï']) {
      expect(brickOfPath(`${modulePath(name)}.py`)).toBe(name);
    }
    for (const path of ['__init__.py', 'txt/__init__.py', 'double.txt', 'a.b.py', 'my brick.py', 'a//b.py', '%E0.py']) {
      expect(brickOfPath(path), path).toBeUndefined();
    }
  });

  it('refuses a name with an empty part, or a part __init__', async () => {
    for (const name of ['a..b', '.a', 'a.', '__init__', 'txt.__init__']) {
      expect((await rejection(() => modulePath(name))).code, name).toBe(Code.INVALID_ARGUMENT);
    }
  });
});

describe('a brick file', () => {
  it('is a module that defines handle() at its top level, as bridge-core finds them', () => {
    expect(isBrickFile('double.py', DOUBLE)).toBe(true);
    expect(isBrickFile('txt/uppercase.py', 'import re\n\n\ndef handle(text: str) -> str:\n    return text.upper()\n')).toBe(true);
    // Its signature can run over several lines
    expect(isBrickFile('double.py', 'def handle(\n    x: float,\n) -> float:\n    return 2 * x\n')).toBe(true);
    expect(isBrickFile('double.py', 'def handle(x)')).toBe(false);
    expect(isBrickFile('double.py', 'class A:\n    def handle(self):\n        pass\n')).toBe(false);
    expect(isBrickFile('double.py', 'def helper(x):\n    return x\n')).toBe(false);
  });

  it("isn't a private module, a test, a package's __init__.py or a name no brick has", () => {
    for (const path of ['_helpers.py', 'txt/_shared.py', 'test_double.py', 'double_test.py', 'Test_Double.py', 'DOUBLE_TEST.py', '__init__.py', 'txt/__init__.py', 'a.b.py']) {
      expect(isBrickFile(path, DOUBLE), path).toBe(false);
    }
  });
});

describe("the workspace's library", () => {
  it('is a Python identifier in ASCII, which none of the app\'s libraries is', () => {
    for (const name of ['workspace', 'my_lib', '_x', 'Lib2']) {
      expect(isLibraryName(name), name).toBe(true);
    }
    for (const name of ['', '2lib', 'my-lib', 'my.lib', 'my lib', 'ünï']) {
      expect(isLibraryName(name), name).toBe(false);
    }
    expect(isLibraryName('examples', ['examples'])).toBe(false);
    expect(isLibraryName('examples', ['other'])).toBe(true);
  });

  it("is pyproject.toml's [tool.bricks] name, with browser-exclude's module paths and its declared packages", () => {
    expect(readPyproject(pyprojectText('workspace'))).toEqual({ name: 'workspace', browserExclude: [], packages: [] });
    const text = [
      '[project]', 'name = "my-project"  # the package', '', '[ tool . bricks ]', "name = 'mine'", 'browser-exclude = [',
      '  "big.model",  # too big for the browser', "  'gpu.train',", ']', 'packages = ["scipy", "scikit-learn"]', '', '[tool.other]', 'name = "not this"', '',
    ].join('\r\n');
    expect(readPyproject(text)).toEqual({ name: 'mine', browserExclude: ['big.model', 'gpu.train'], packages: ['scipy', 'scikit-learn'] });
    expect(readPyproject('[tool.bricks]\nname = "esc\\u00e9\\"q"\n').name).toBe('escé"q');
  });

  it("refuses a pyproject.toml without [tool.bricks]'s name, or whose browser-exclude or packages isn't a list of names", async () => {
    for (const text of ['', '[project]\nname = "workspace"\n', '[tool.bricks]\nbrowser-exclude = []\n', '[tool.bricks]\nname = ""\n', '[tool.bricks]\nname = 3\n',
      '[tool.bricks]\nname = "mine"\nbrowser-exclude = "big"\n', '[tool.bricks]\nname = "mine"\npackages = "scipy"\n',
      '[tool.bricks]\nname = "mine"\npackages = ["scipy>=1.14"]\n', '[tool.bricks]\nname = "mine"\npackages = ["Scikit_Learn"]\n']) {
      expect((await rejection(() => readPyproject(text))).code, text).toBe(Code.INVALID_ARGUMENT);
    }
  });

  it("is renamed in [tool.bricks], and in [project] when it was the project's name too, leaving the rest of the file as it was", () => {
    expect(withLibraryName(pyprojectText('workspace'), 'mine')).toBe(pyprojectText('mine'));
    const text = [
      '# My bricks', '[project]', 'name   =   "workspace"   # same as the library', 'version = "0.3.0"', 'dependencies = ["pandas>=2"]', '',
      '[tool.bricks]', "name = 'workspace' # the library", 'browser-exclude = ["big.model"]', '',
    ].join('\n');
    expect(withLibraryName(text, 'mine')).toBe(text.replace('"workspace"   #', '"mine"   #').replace("'workspace' #", '"mine" #'));
    // A project of another name keeps it
    const other = '[project]\nname = "my-project"\n\n[tool.bricks]\nname = "workspace"\n';
    expect(withLibraryName(other, 'mine')).toBe('[project]\nname = "my-project"\n\n[tool.bricks]\nname = "mine"\n');
    // Line ends stay as they were
    expect(withLibraryName('[tool.bricks]\r\nname = "workspace"\r\n', 'mine')).toBe('[tool.bricks]\r\nname = "mine"\r\n');
  });

  it('gets a [tool.bricks] table at the end of a file without one', () => {
    expect(withLibraryName('[project]\nname = "my-project"\n', 'mine')).toBe('[project]\nname = "my-project"\n\n[tool.bricks]\nname = "mine"\n');
    expect(withLibraryName('[project]\nname = "my-project"', 'mine')).toBe('[project]\nname = "my-project"\n\n[tool.bricks]\nname = "mine"\n');
    expect(readPyproject(withLibraryName('', 'mine')).name).toBe('mine');
  });
});

describe('.gitignore', () => {
  it("lists the snapshots git ignores and the sync's conflict copies", () => {
    expect(gitignoreText()).toBe('.dagboard/snapshots/\nconflicts/\n');
  });

  it('keeps what the user wrote, adding only the paths it lacks at its end', () => {
    expect(gitignoreText('node_modules/\n')).toBe('node_modules/\n.dagboard/snapshots/\nconflicts/\n');
    expect(gitignoreText('node_modules/')).toBe('node_modules/\n.dagboard/snapshots/\nconflicts/\n');
    expect(gitignoreText('conflicts/\n*.pyc\n')).toBe('conflicts/\n*.pyc\n.dagboard/snapshots/\n');
    const complete = '*.pyc\n/.dagboard/snapshots/\n  conflicts/  \n';
    expect(gitignoreText(complete)).toBe(complete);
  });
});

describe('the lock', () => {
  const R = create(RuntimeDescriptorSchema, { id: R_ID });

  it('has the format, the edition, the libraries by name and the runtimes in id order, each by its ref, and reads back', () => {
    const bytes = lockFile({ libraries: [{ name: 'zeta', version: '1.0.0' }, { name: 'examples' }], runtimes: [R, PYODIDE] });
    expect(JSON.parse(decode(bytes))).toEqual({
      edition: 'single-user', format: 3, libraries: [{ name: 'examples' }, { name: 'zeta', version: '1.0.0' }],
      runtimes: [
        { id: 'microquant/pyodide', language: 'python', languageVersion: '3.14.2', dependencies: PYODIDE.dependencies.map(({ name, version }) => ({ name, version })) },
        { id: 'microquant/r' },
      ],
    });
    expect(readLock(bytes)).toEqual({
      format: 3, edition: 'single-user', backup: false, libraries: [{ name: 'examples' }, { name: 'zeta', version: '1.0.0' }], runtimes: [PYODIDE, R],
    });
    expect(readLock(lockFile({ libraries: [], runtimes: [] }, 'multi-user'))).toMatchObject({ edition: 'multi-user' });
    // A whole workspace's export says it's a backup
    const backup = lockFile({ libraries: [], runtimes: [] }, 'single-user', true);
    expect(JSON.parse(decode(backup))).toEqual({ backup: true, edition: 'single-user', format: 3, libraries: [], runtimes: [] });
    expect(readLock(backup)).toMatchObject({ backup: true });
    expect(readLock(json({ format: 2, backup: 'yes' }))).toMatchObject({ backup: false });
    expect(Buffer.compare(lockFile({ libraries: [{ name: 'examples' }], runtimes: [PYODIDE, R] }), lockFile({ libraries: [{ name: 'examples' }], runtimes: [R, PYODIDE] }))).toBe(0);
  });

  it('reads format 2, whose runtimes are named by their stored ids, and either form in either format', () => {
    const runtimes = [{ id: PYODIDE_ID, language: 'python', languageVersion: '3.14.2', dependencies: [{ name: 'examples', version: '0.1.0' }, { name: 'pandas', version: '2.2.3' }] }, { id: R_ID }];
    expect(readLock(json({ format: 2, edition: 'single-user', runtimes }))).toMatchObject({ format: 2, runtimes: [PYODIDE, R] });
    expect(readLock(json({ format: 3, runtimes: [runtimes[0], { id: 'microquant/r' }] })).runtimes).toEqual([PYODIDE, R]);
    expect(readLock(json({ format: 2, runtimes: [{ id: 'acme/shared/py' }, { id: '_root.lib/r' }] })).runtimes.map(({ id }) => [id?.org, id?.bucket, id?.name]))
      .toEqual([['acme', 'shared', 'py'], ['_root', 'lib', 'r']]);
  });

  it('pins the environment release the workspace runs on, and refuses a name that isn\'t one', async () => {
    const bytes = lockFile({ libraries: [], runtimes: [], environment: 'py-2026.10' });
    expect(JSON.parse(decode(bytes))).toEqual({ edition: 'single-user', environment: 'py-2026.10', format: 3, libraries: [], runtimes: [] });
    expect(readLock(bytes)).toMatchObject({ environment: 'py-2026.10' });
    expect(readLock(lockFile({ libraries: [], runtimes: [] }))).not.toHaveProperty('environment');
    expect((await rejection(() => lockFile({ libraries: [], runtimes: [], environment: 'latest' }))).code).toBe(Code.INVALID_ARGUMENT);
    for (const environment of ['latest', 2026, null]) {
      expect((await rejection(() => readLock(json({ format: 3, environment })))).code).toBe(Code.INVALID_ARGUMENT);
    }
  });

  it('refuses two runtimes with one id', async () => {
    expect((await rejection(() => lockFile({ libraries: [], runtimes: [R, create(RuntimeDescriptorSchema, { id: R_ID, language: 'r' })] }))).code)
      .toBe(Code.INVALID_ARGUMENT);
  });

  it('is refused in a newer format with FAILED_PRECONDITION, and when it isn\'t a lock with INVALID_ARGUMENT', async () => {
    expect(await rejection(() => readLock(json({ format: 5, edition: 'single-user' })))).toMatchObject({
      code: Code.FAILED_PRECONDITION, message: 'the workspace has format version 5, and this app reads up to 4',
    });
    // Format 4 reads, but not where the app would write the workspace back in format 3
    expect(readLock(json({ format: 4, edition: 'single-user' }))).toMatchObject({ format: 4, edition: 'single-user' });
    expect(await rejection(() => readLock(json({ format: 4, edition: 'single-user' }), REPO_FORMAT))).toMatchObject({
      code: Code.FAILED_PRECONDITION, message: "the workspace is in workspace format 4, which this release of the app reads but doesn't write yet",
    });
    for (const lock of [{ format: 1 }, { format: '2' }, { format: 2.5 }, [], { format: 2, libraries: {} }, { format: 2, libraries: [{ version: '1' }] },
      { format: 2, runtimes: [{ language: 'python' }] }, { format: 2, runtimes: [{ id: R_ID }, { id: R_ID }] },
      { format: 3, runtimes: [{ id: R_ID }, { id: 'microquant/r' }] }, { format: 3, runtimes: [{ id: 'microquant/examples/math.sqrt' }] },
      { format: 3, runtimes: [{ id: 'a//b' }] }]) {
      expect((await rejection(() => readLock(json(lock)))).code, JSON.stringify(lock)).toBe(Code.INVALID_ARGUMENT);
    }
    expect((await rejection(() => readLock(encode('{')))).code).toBe(Code.INVALID_ARGUMENT);
  });

  it('gives its format and edition to a peek, which reads a newer format without refusing it', () => {
    expect(peekRepo(new Map([['.dagboard/lock.json', json({ format: 5, edition: 'single-user' })]]))).toEqual({ formatVersion: 5, edition: 'single-user', build: '', backup: false });
    expect(peekRepo(new Map([['.dagboard/lock.json', json({ format: 2, edition: 'single-user', backup: true })]]))).toMatchObject({ formatVersion: 2, backup: true });
    expect(peekRepo(new Map())).toEqual({ formatVersion: 3, edition: '', build: '', backup: false });
    // A repo in format 4 without a lock has its layout's format
    expect(peekRepo(new Map([['settings.json', json({ format: 4 })]]))).toEqual({ formatVersion: 4, edition: '', build: '', backup: false });
  });
});

describe('a dagboard file', () => {
  const ids = repoBrickIds('workspace', ['examples', 'other']);
  const dagboard = fromJson(DagboardSchema, {
    dag: { nodes: { 1: { function: { functionId: '_private/double' } }, 2: { function: { functionId: '_root.lib/examples/math.sqrt' } }, 3: { function: { functionId: '_root.lib/other/x' } } } },
    tabs: [{ name: 'Main' }],
  });
  const searchMetadata = { singleValue: { description: 'Movers', icon: 'typcn:chart-line' }, multiValue: { tags: { items: ['example'] } } };
  const bytes = dgbFile({ id: 'Market Movers', dagboard, searchMetadata }, ids);

  it("names the workspace's bricks by their module path, relative, and the libraries' <library>/<module.path>, and reads back", () => {
    expect(JSON.parse(decode(bytes))).toMatchObject({
      format: 'dgb/1', title: 'Market Movers', description: 'Movers', icon: 'typcn:chart-line', tags: ['example'],
      dagboard: { dag: { nodes: { 1: { function: { functionId: 'double' } }, 2: { function: { functionId: 'examples/math.sqrt' } }, 3: { function: { functionId: 'other/x' } } } } },
    });
    expect(readDgbFile('dagboards/Market Movers.dgb', bytes, ids)).toEqual({ id: 'Market Movers', dagboard, searchMetadata, unresolved: [] });
    // As files written before relative references name them, by the workspace's library
    const older = new TextEncoder().encode(decode(bytes).replace('"functionId": "double"', '"functionId": "workspace/double"'));
    expect(readDgbFile('dagboards/Market Movers.dgb', older, ids).dagboard).toEqual(dagboard);
  });

  it("keeps a reference to a library the app doesn't have, and lists it", () => {
    const read = readDgbFile('dagboards/Market Movers.dgb', bytes, repoBrickIds('workspace', ['examples']));
    expect(read.unresolved).toEqual(['other/x']);
    expect(read.dagboard.dag?.nodes[3]?.union).toMatchObject({ case: 'function', value: { functionId: 'other/x' } });
  });

  it("is refused when it isn't at its title's name, or isn't a dgb/1 file, and in a newer format with FAILED_PRECONDITION", async () => {
    expect(await rejection(() => readDgbFile('dagboards/Other.dgb', bytes, ids))).toMatchObject({
      code: Code.INVALID_ARGUMENT, message: 'dagboards/Other.dgb holds the dagboard "Market Movers", whose file is dagboards/Market Movers.dgb',
    });
    const file = JSON.parse(decode(bytes)) as Record<string, unknown>;
    expect((await rejection(() => readDgbFile('dagboards/Market Movers.dgb', encode('{'), ids))).code).toBe(Code.INVALID_ARGUMENT);
    expect((await rejection(() => readDgbFile('dagboards/Market Movers.dgb', json({ ...file, unknown: 1 }), ids))).code).toBe(Code.INVALID_ARGUMENT);
    expect((await rejection(() => readDgbFile('dagboards/ x.dgb', json({ ...file, title: ' x' }), ids))).code).toBe(Code.INVALID_ARGUMENT);
    expect((await rejection(() => readDgbFile('dagboards/Market Movers.dgb', json({ ...file, format: 'dgb/2' }), ids))).code).toBe(Code.FAILED_PRECONDITION);
  });
});

describe('the other files', () => {
  it("keep a dagboard's results under its title, with it when they're kept with it and in .dagboard/snapshots/ otherwise", async () => {
    const snapshot = fromJson(DagResultsSchema, { results: [{ id: 1, results: { items: [] } }], computationUuid: 'run' });
    expect(snapshotFile('D1', snapshot, true).path).toBe('dagboards/D1.results.json');
    expect(snapshotFile('D1', snapshot, false).path).toBe('.dagboard/snapshots/D1.json');
    for (const results of [true, false]) {
      const { path, bytes } = snapshotFile('D1', snapshot, results);
      expect(readSnapshotFile(path, bytes)).toEqual({ title: 'D1', snapshot, results });
      expect((await rejection(() => readSnapshotFile(path.replace('D1', 'D2'), bytes))).code).toBe(Code.INVALID_ARGUMENT);
    }
  });

  it("keep the workspace's part of the user's settings, without the device's or the workspace's library, which pyproject.toml names", () => {
    const shared = { committedResults: ['D1'], gitRemote: 'https://github.com/ada/dagboards' };
    const userSettings = fromJson(UserSettingsSchema, {
      favourites: ['a'], theme: 'dark', language: 'fr',
      siteAppearance: { colorScheme: 'dark', displayKeyboardShortcuts: true, styles: { workspaceLibrary: 'mine', radius: 'md', tipsOff: true, ...shared } },
    });
    const { path, bytes } = settingFile({ kind: 'user', id: 'studio.settings', userSettings });
    expect(path).toBe('.dagboard/settings/user.json');
    expect(JSON.parse(decode(bytes))).toEqual({ id: 'studio.settings', userSettings: { favourites: ['a'], siteAppearance: { styles: shared } } });
    expect(readSettingFile(path, bytes)).toMatchObject({ kind: 'user', userSettings: { siteAppearance: { styles: shared } } });
    // Settings with none of the workspace's but the library write the favourites alone
    const device = fromJson(UserSettingsSchema, { siteAppearance: { colorScheme: 'light', styles: { workspaceLibrary: 'mine', seenTips: ['home'] } } });
    expect(JSON.parse(decode(settingFile({ kind: 'user', id: 'studio.settings', userSettings: device }).bytes))).toEqual({ id: 'studio.settings', userSettings: {} });
  });

  it("read a file's device settings back, as starting values for a browser without its own", () => {
    const userSettings = fromJson(UserSettingsSchema, { favourites: ['a'], siteAppearance: { colorScheme: 'dark', styles: { tipsOff: true, exportReminder: { off: true } } } });
    const bytes = new TextEncoder().encode(JSON.stringify({ id: 'studio.settings', userSettings: toJson(UserSettingsSchema, userSettings) }));
    expect(readSettingFile('.dagboard/settings/user.json', bytes)).toMatchObject({ userSettings: { siteAppearance: { colorScheme: 'dark', styles: { tipsOff: true } } } });
  });

  it("name the user's favourite dagboards by their refs, the user's own by title, and read either form back", () => {
    const favourites = ['dashboard:_root._private.Market Movers', 'dashboard:_root._private.v1.2', 'dashboard:acme.shared.Fx', 'other'];
    const userSettings = fromJson(UserSettingsSchema, { favourites });
    const { path, bytes } = settingFile({ kind: 'user', id: 'studio.settings', userSettings });
    expect(JSON.parse(decode(bytes))).toEqual({
      id: 'studio.settings', userSettings: { favourites: ['dagboard:Market Movers', 'dagboard:v1.2', 'dagboard:acme/shared/Fx', 'other'] },
    });
    expect(readSettingFile(path, bytes)).toMatchObject({ userSettings: { favourites } });
    // As format 2 has them
    expect(readSettingFile(path, json({ id: 'studio.settings', userSettings: { favourites } }))).toMatchObject({ userSettings: { favourites } });
  });

  it("keep a brick's metadata with its code's hash, which is read only for that code", async () => {
    const bytes = await metadataFile(DOUBLE, metadata('Doubles x.'));
    const file = JSON.parse(decode(bytes)) as { code: string };
    expect(file).toEqual({ code: expect.stringMatching(/^[A-Za-z0-9+/]{43}=$/), metadata: { doc: 'Doubles x.', runtimeEnvId: 'microquant/pyodide' } });
    await expect(readMetadataFile(bytes, DOUBLE)).resolves.toEqual(metadata('Doubles x.'));
    // As format 2 has it, its runtime by its stored id
    await expect(readMetadataFile(json({ code: file.code, metadata: { doc: 'Doubles x.', runtimeEnvId: PYODIDE_ID } }), DOUBLE)).resolves.toEqual(metadata('Doubles x.'));
    // And a runtime that isn't one, which its runtime reads again
    await expect(readMetadataFile(json({ code: file.code, metadata: { doc: 'Doubles x.', runtimeEnvId: 'microquant/examples/math.sqrt' } }), DOUBLE)).resolves.toBeUndefined();
    await expect(readMetadataFile(bytes, `${DOUBLE}\n`)).resolves.toBeUndefined();
    await expect(readMetadataFile(undefined, DOUBLE)).resolves.toBeUndefined();
    await expect(readMetadataFile(encode('{'), DOUBLE)).resolves.toBeUndefined();
    // Metadata without its runtime is read again
    await expect(readMetadataFile(await metadataFile(DOUBLE, fromJson(FunctionMetadataSchema, { doc: 'x' })), DOUBLE)).resolves.toBeUndefined();
  });

  it('mark the package, and each of its folders that holds bricks, with __init__.py', () => {
    expect(initPaths('workspace', [])).toEqual(['workspace/__init__.py']);
    expect(initPaths('mine', ['d', 'a.b.c', 'a.x'])).toEqual(['mine/__init__.py', 'mine/a/__init__.py', 'mine/a/b/__init__.py']);
  });
});

describe('a zip of the folder', () => {
  const repo = (prefix = '') => new Map([[`${prefix}pyproject.toml`, encode(pyprojectText('workspace'))], [`${prefix}dagboards/D1.dgb`, encode('{}')]]);

  it('has its files under one top folder, as archivers zip a folder, which are read from there', () => {
    expect([...fromTopFolder(repo('my workspace/')).keys()]).toEqual(['pyproject.toml', 'dagboards/D1.dgb']);
    // macOS adds its own folder beside it
    expect([...fromTopFolder(new Map([...repo('ws/'), ['__MACOSX/ws/._pyproject.toml', new Uint8Array()]])).keys()]).toEqual(['pyproject.toml', 'dagboards/D1.dgb']);
    // A format 1 bundle, by its manifest
    expect([...fromTopFolder(new Map([['old/manifest.json', encode('{}')], ['old/dagboards/D1.json', encode('{}')]])).keys()])
      .toEqual(['manifest.json', 'dagboards/D1.json']);
  });

  it('is read as it is when its root has the repo, or when no one top folder does', () => {
    const root = repo();
    expect(fromTopFolder(root)).toBe(root);
    const two = new Map([...repo('a/'), ...repo('b/')]);
    expect(fromTopFolder(two)).toBe(two);
    const none = new Map([['ws/notes.txt', encode('')]]);
    expect(fromTopFolder(none)).toBe(none);
  });

  it('is a repo when it has a pyproject.toml and no manifest.json', () => {
    expect(isRepo(repo())).toBe(true);
    expect(isRepo(new Map([...repo(), ['manifest.json', encode('{}')]]))).toBe(false);
    expect(isRepo(new Map([['manifest.json', encode('{}')]]))).toBe(false);
  });

  it("is a repo in format 4 by format 4's own files, or its lock, and is read from its top folder by its settings.json too", () => {
    const format4 = (prefix = '') => new Map([[`${prefix}settings.json`, json({ format: 4 })], [`${prefix}dagboards/D1.dgb`, encode('{}')]]);
    expect(isRepo(format4())).toBe(true);
    expect(isRepo(new Map([['pyenv.json', json({ format: 4 })]]))).toBe(true);
    expect(isRepo(new Map([['logicbricks/python/mine/double.py', encode(DOUBLE)]]))).toBe(true);
    expect(isRepo(new Map([['.dagboard/lock.json', json({ format: 4 })], ['dagboards/D1.dgb', encode('{}')]]))).toBe(true);
    // A lock of format 3, or a dagboard alone, is no repo without its pyproject.toml, as before format 4
    expect(isRepo(new Map([['.dagboard/lock.json', json({ format: 3 })], ['dagboards/D1.dgb', encode('{}')]]))).toBe(false);
    expect(isRepo(new Map([['dagboards/D1.dgb', encode('{}')]]))).toBe(false);
    expect([...fromTopFolder(format4('my workspace/')).keys()]).toEqual(['settings.json', 'dagboards/D1.dgb']);
    expect([...fromTopFolder(new Map([['ws/pyenv.json', json({ format: 4 })]])).keys()]).toEqual(['pyenv.json']);
  });
});

describe('a repo', () => {
  const snapshot = (n: number) => fromJson(DagResultsSchema, { results: [{ id: 1, results: { items: [] } }], computationUuid: `run-${n}` });
  const CONTENTS: RepoContents = {
    library: 'mine',
    appLibraries: ['examples'],
    lock: { libraries: [{ name: 'examples', version: '0.1.0' }], runtimes: [PYODIDE] },
    dagboards: [
      { id: 'Kept', dagboard: fromJson(DagboardSchema, { dag: { nodes: { 1: { function: { functionId: '_private/txt.upper' } } } } }), searchMetadata: null, snapshot: snapshot(1), results: true },
      { id: 'Ignored', dagboard: create(DagboardSchema), searchMetadata: null, snapshot: snapshot(2) },
    ],
    bricks: [{ id: '_private/txt.upper', code: 'def handle(text):\n    return text.upper()\n', metadata: metadata('Upper.') }, { id: '_private/double', code: DOUBLE }],
    data: [{ path: 'prices/aapl.csv', bytes: encode('date,close\n') }],
  };

  it('is written as its files, and read back', async () => {
    const files = await writeRepo(CONTENTS);
    expect([...files.keys()].sort()).toEqual([
      '.dagboard/bricks/txt/upper.json', '.dagboard/lock.json', '.dagboard/snapshots/Ignored.json', '.gitignore', 'README.md', 'dagboards/Ignored.dgb',
      'dagboards/Kept.dgb', 'dagboards/Kept.results.json', 'data/prices/aapl.csv', 'mine/__init__.py', 'mine/double.py', 'mine/txt/__init__.py',
      'mine/txt/upper.py', 'pyproject.toml',
    ]);
    expect(decode(files.get('pyproject.toml'))).toBe(pyprojectText('mine'));
    // The README names the library, with no link while no repo is known
    expect(decode(files.get('README.md'))).toBe(readmeText({ library: 'mine' }));
    expect(decode(files.get('mine/double.py'))).toBe(DOUBLE);
    expect(files.get('mine/__init__.py')).toEqual(new Uint8Array());
    expect(await readRepo(files, ['examples'])).toEqual({
      formatVersion: 3, edition: 'single-user', build: '', library: 'mine', folder: 'mine/', backup: false, lock: CONTENTS.lock,
      dagboards: [{ ...CONTENTS.dagboards[1], results: false }, CONTENTS.dagboards[0]],
      // In path order; a brick whose metadata isn't kept has none
      bricks: [{ id: '_private/double', code: DOUBLE }, CONTENTS.bricks[0]],
      data: CONTENTS.data, settings: {}, sources: new Map(), widgets: [],
    });
  });

  it('is read in format 4 as its format-3 conversion is, with the same bricks, ids and dagboards, from logicbricks/python/<library>/', async () => {
    const files = await writeRepo(CONTENTS);
    const format4 = format4Of(files);
    expect([...format4.keys()].filter((path) => path.endsWith('.py')).sort()).toEqual([
      'logicbricks/python/mine/__init__.py', 'logicbricks/python/mine/double.py', 'logicbricks/python/mine/txt/__init__.py', 'logicbricks/python/mine/txt/upper.py',
    ]);
    expect(format4.has('pyproject.toml')).toBe(false);
    const three = await readRepo(files, ['examples']);
    expect(await readRepo(format4, ['examples'])).toEqual({ ...three, formatVersion: 4, folder: 'logicbricks/python/mine/' });
    // Without a lock, the layout's format
    format4.delete('.dagboard/lock.json');
    expect(await readRepo(format4, ['examples'])).toMatchObject({ formatVersion: 4, library: 'mine', bricks: three.bricks, dagboards: three.dagboards });
  });

  it("reads format 4's settings.json as format 3's settings files: its favourites, the results it keeps, its remote and its appearance", async () => {
    const userSettings = fromJson(UserSettingsSchema, {
      favourites: ['dashboard:_root._private.Kept'], siteAppearance: { styles: { committedResults: ['Kept'], gitRemote: 'https://github.com/ada/rates' } },
    });
    const settings = { user: { id: 'studio.settings', userSettings }, appearance: { id: 'studio.settings', appearance: fromJson(AppearanceSchema, { primaryColor: 'teal' }) } };
    const files = await writeRepo({ ...CONTENTS, settings });
    const format4 = format4Of(files);
    expect(JSON.parse(decode(format4.get('settings.json')))).toEqual({
      format: 4, library: { python: 'mine' }, favourites: ['dagboard:Kept'], keepResults: ['Kept'], remote: 'https://github.com/ada/rates', appearance: { primaryColor: 'teal' },
    });
    expect((await readRepo(format4, ['examples'])).settings).toEqual((await readRepo(files, ['examples'])).settings);
    // .dagboard/settings/ isn't format 4's, so its files there are left alone
    format4.set('.dagboard/settings/user.json', files.get('.dagboard/settings/user.json')!);
    format4.set('settings.json', json({ format: 4, library: { python: 'mine' } }));
    expect((await readRepo(format4, ['examples'])).settings).toEqual({});
  });

  it("is read in format 4 when it has format 4's files and a pyproject.toml too, which is just a file then", async () => {
    const format4 = format4Of(await writeRepo(CONTENTS));
    format4.set('pyproject.toml', encode(pyprojectText('other')));
    format4.set('other/triple.py', encode('def handle(x: float) -> float:\n    return 3 * x\n'));
    const read = await readRepo(format4, ['examples']);
    expect(read).toMatchObject({ library: 'mine', folder: 'logicbricks/python/mine/' });
    expect(read.bricks.map(({ id }) => id)).toEqual(['_private/double', '_private/txt.upper']);
  });

  it("names the library 'workspace' in format 4 when settings.json names none, or there's none", async () => {
    const format4 = format4Of(await writeRepo({ ...CONTENTS, library: 'workspace' }));
    format4.set('settings.json', json({ format: 4 }));
    expect(await readRepo(format4, ['examples'])).toMatchObject({ library: 'workspace', folder: 'logicbricks/python/workspace/' });
    format4.delete('settings.json');
    expect((await readRepo(format4, ['examples'])).bricks.map(({ id }) => id)).toEqual(['_private/double', '_private/txt.upper']);
  });

  it("is refused in format 4 for a settings.json or pyenv.json the format refuses, an app's library, and a newer format", async () => {
    const files = async (change: (files: Map<string, Uint8Array>) => void) => {
      const format4 = format4Of(await writeRepo(CONTENTS));
      change(format4);
      return format4;
    };
    const cases: [string, Map<string, Uint8Array>, number][] = [
      ['settings.json that isn\'t JSON', await files((f) => f.set('settings.json', encode('{'))), Code.INVALID_ARGUMENT],
      ['a library that isn\'t an identifier', await files((f) => f.set('settings.json', json({ format: 4, library: { python: 'my-lib' } }))), Code.INVALID_ARGUMENT],
      ["an app's library as the workspace's", await files((f) => f.set('settings.json', json({ format: 4, library: { python: 'examples' } }))), Code.INVALID_ARGUMENT],
      ['a pyenv.json with a package off its names', await files((f) => f.set('pyenv.json', json({ format: 4, packages: { SciPy: '*' } }))), Code.INVALID_ARGUMENT],
      ['a newer settings.json', await files((f) => f.set('settings.json', json({ format: 5 }))), Code.FAILED_PRECONDITION],
      ['a newer lock', await files((f) => f.set('.dagboard/lock.json', json({ format: 5 }))), Code.FAILED_PRECONDITION],
    ];
    for (const [what, repoFiles, code] of cases) {
      expect({ what, code: (await rejection(() => readRepo(repoFiles, ['examples']))).code }).toEqual({ what, code });
    }
  });

  it("keeps where its dagboards from outside came from, which are read only from a backup's", async () => {
    const sources = new Map([['Kept', { file: 'kept.zip', trusted: '2026-10-20T08:00:00.000Z', bricks: { 'txt.upper': 'hash' } }]]);
    const backup = await writeRepo({ ...CONTENTS, backup: true, sources });
    expect(JSON.parse(decode(backup.get('.dagboard/sources.json')))).toEqual({
      dagboards: { Kept: { bricks: { 'txt.upper': 'hash' }, file: 'kept.zip', trusted: '2026-10-20T08:00:00.000Z' } },
    });
    expect(await readRepo(backup, ['examples'])).toMatchObject({ backup: true, sources });
    // Another repo's are its author's, not the workspace's
    const other = await writeRepo({ ...CONTENTS, sources });
    expect(other.has('.dagboard/sources.json')).toBe(true);
    expect(await readRepo(other, ['examples'])).toMatchObject({ backup: false, sources: new Map() });
    expect((await writeRepo(CONTENTS)).has('.dagboard/sources.json')).toBe(false);
    backup.set('.dagboard/sources.json', encode('{"dagboards": {"Kept": {"file": 1}}}'));
    expect((await rejection(() => readRepo(backup, ['examples']))).code).toBe(Code.INVALID_ARGUMENT);
  });

  it("leaves out the package's modules that aren't bricks, and the files that aren't the repo's", async () => {
    const files = await writeRepo(CONTENTS);
    for (const path of ['mine/_shared.py', 'mine/test_double.py', 'mine/txt/double_test.py', 'conflicts/dagboards/Kept.dgb', 'notes.md', 'other/brick.py']) {
      files.set(path, encode(DOUBLE));
    }
    files.set('mine/helpers.py', encode('def helper(x):\n    return x\n'));
    // A brick whose handle() is gone, which .dagboard/bricks/ doesn't describe, is a module like the rest
    files.set('mine/txt/upper.py', encode('def upper(text):\n    return text.upper()\n'));
    files.delete('.dagboard/bricks/txt/upper.json');
    const read = await readRepo(files, ['examples']);
    expect(read.bricks).toEqual([{ id: '_private/double', code: DOUBLE }]);
    expect(read.dagboards.map(({ id }) => id)).toEqual(['Ignored', 'Kept']);
  });

  it("leaves out the system's own files in data/, as the folder sync does, such as .DS_Store, an Office lock file or .gitkeep", async () => {
    const files = await writeRepo(CONTENTS);
    for (const path of ['data/.DS_Store', 'data/prices/.DS_Store', 'data/Thumbs.db', 'data/prices/desktop.ini', 'data/~$Budget.xlsx', 'data/.gitkeep', 'data/.cache/aapl.csv']) {
      files.set(path, encode('x'));
    }
    expect((await readRepo(files, ['examples'])).data).toEqual(CONTENTS.data);
  });

  it("takes a module that .dagboard/bricks/ describes as one of the app's bricks, whatever bridge-core would find, such as _helper", async () => {
    const files = await writeRepo({ ...CONTENTS, bricks: [{ id: '_private/_helper', code: 'def handle(x)\n', metadata: metadata('Kept.') }] });
    expect(files.has('mine/_helper.py')).toBe(true);
    expect((await readRepo(files, ['examples'])).bricks).toEqual([{ id: '_private/_helper', code: 'def handle(x)\n', metadata: metadata('Kept.') }]);
  });

  it("takes the results kept with a dagboard before the snapshot git ignores, and leaves out results of no dagboard", async () => {
    const files = await writeRepo(CONTENTS);
    const other = snapshotFile('Kept', snapshot(9), false);
    files.set(other.path, other.bytes);
    const stray = snapshotFile('Gone', snapshot(9), false);
    files.set(stray.path, stray.bytes);
    expect((await readRepo(files, ['examples'])).dagboards).toEqual([expect.objectContaining({ id: 'Ignored' }), CONTENTS.dagboards[0]]);
  });

  it("is refused when it can't be read, as a newer format with FAILED_PRECONDITION", async () => {
    const files = async (change: (files: Map<string, Uint8Array>) => void) => {
      const written = await writeRepo(CONTENTS);
      change(written);
      return written;
    };
    const cases: [string, Map<string, Uint8Array>, number][] = [
      ['no pyproject.toml', await files((f) => f.delete('pyproject.toml')), Code.INVALID_ARGUMENT],
      ["an app's library as the workspace's", await files((f) => f.set('pyproject.toml', encode(pyprojectText('examples')))), Code.INVALID_ARGUMENT],
      ['a library that isn\'t an identifier', await files((f) => f.set('pyproject.toml', encode(pyprojectText('my-lib')))), Code.INVALID_ARGUMENT],
      ['a newer lock', await files((f) => f.set('.dagboard/lock.json', json({ format: 5 }))), Code.FAILED_PRECONDITION],
      ['a dagboard at another title\'s name', await files((f) => f.set('dagboards/Other.dgb', f.get('dagboards/Kept.dgb')!)), Code.INVALID_ARGUMENT],
      ['results at another title\'s name', await files((f) => f.set('dagboards/Other.results.json', f.get('dagboards/Kept.results.json')!)), Code.INVALID_ARGUMENT],
      ['a brick that isn\'t UTF-8', await files((f) => f.set('mine/double.py', new Uint8Array([0xff]))), Code.INVALID_ARGUMENT],
      ['a malformed setting', await files((f) => f.set('.dagboard/settings/user.json', json({ id: 'studio.settings', userSettings: { favourites: 'a' } }))), Code.INVALID_ARGUMENT],
      ['a data path outside data/', await files((f) => f.set('data/../x', encode(''))), Code.INVALID_ARGUMENT],
    ];
    for (const [what, repoFiles, code] of cases) {
      expect({ what, code: (await rejection(() => readRepo(repoFiles, ['examples']))).code }).toEqual({ what, code });
    }
  });

  it("isn't written with contents a reader would refuse", async () => {
    const cases: [string, Partial<RepoContents>][] = [
      ["an app's library as the workspace's", { library: 'examples' }],
      ['a library that isn\'t an identifier', { library: 'my-lib' }],
      ['a brick outside _private/', { bricks: [{ id: '_root.lib/examples/x', code: DOUBLE }] }],
      ['a brick no file can hold', { bricks: [{ id: '_private/a..b', code: DOUBLE }] }],
      ['two dagboards with one id', { dagboards: [CONTENTS.dagboards[1]!, CONTENTS.dagboards[1]!] }],
      ['a dagboard id with spaces at its ends', { dagboards: [{ ...CONTENTS.dagboards[1]!, id: 'Kept ' }] }],
    ];
    for (const [what, change] of cases) {
      expect({ what, code: (await rejection(() => writeRepo({ ...CONTENTS, ...change }))).code }).toEqual({ what, code: Code.INVALID_ARGUMENT });
    }
  });
});

describe('the README', () => {
  const REPO = { host: 'github.com', path: 'ada/dagboards' } as const;

  it('names the library and what the repo holds, and has no link while no repo is known', () => {
    const text = readmeText({ library: 'mine' });
    expect(text.startsWith('# mine\n')).toBe(true);
    expect(text).not.toContain('](https://dagboard.ai/open');
    expect(text).toContain("A link here opens this repo's dagboards in the app once the URL of the repo this folder is pushed to is entered in the app");
    expect(text).toContain("Opening them runs this repo's Python code in your browser, once you've reviewed it");
    expect(text).toContain('- `mine/`: the library\'s own Logic Bricks');
    expect(text).toContain('- [`dagboards/`](dagboards/): each dagboard');
  });

  it("links to the repo's default branch in the app once the repo is known, naming no dagboard", () => {
    const text = readmeText({ library: 'mine', repo: REPO });
    expect(text).toContain(
      "[Open in dagboard.ai](https://dagboard.ai/open?src=git:github.com/ada/dagboards) opens this repo's dagboards in the app, from its default branch. Opening them runs");
    expect(text).not.toContain('dagboard=');
    expect(text).not.toContain('once the URL of the repo');
  });

  it("knows the README an earlier release wrote in a cloud drive's folder, with the folder's link, and in the account", () => {
    const drive = { drive: 'google-drive', id: 'f1', name: 'dagboard.workspace' } as const;
    expect(earlierReadmeTexts({ library: 'mine' }, undefined)).toEqual([]);
    const [text] = earlierReadmeTexts({ library: 'mine' }, drive);
    expect(text).toContain(
      "[Open in dagboard.ai](https://dagboard.ai/open?src=drive:gdrive/f1) opens this folder's dagboards in the app for the people it's shared with in Google Drive, once they sign in to Google Drive. Opening them runs this folder's Python code");
    expect(text).not.toContain('git:');
    expect(earlierReadmeTexts({ library: 'mine' }, { ...drive, drive: 'dropbox', id: 'id:a/b' })[0])
      .toContain('(https://dagboard.ai/open?src=drive:dropbox/id%3Aa%2Fb) opens this folder\'s dagboards in the app for the people it\'s shared with in Dropbox, once they sign in to Dropbox.');
    expect(earlierReadmeTexts({ library: 'mine', repo: REPO }, drive)[0]).toContain(
      "once they sign in to Google Drive. [This link](https://dagboard.ai/open?src=git:github.com/ada/dagboards) opens them from the default branch of the repo they're pushed to. Opening them runs this folder's Python code");
    // The account's named the repo, and its code the folder's
    const [account] = earlierReadmeTexts({ library: 'mine' }, { drive: 'dagboard', id: 'a1', name: 'dagboard.workspace' });
    expect(account).toBe(readmeText({ library: 'mine' }).replace("runs this repo's Python code", "runs this folder's Python code"));
  });

  it("is written with the link to the repo that the user's settings name, on GitHub or GitLab, whatever its dagboards", async () => {
    const contents = (gitRemote: string): RepoContents => ({
      library: 'mine', appLibraries: [], lock: { libraries: [], runtimes: [] }, bricks: [], data: [],
      dagboards: [{ id: 'Prices', dagboard: create(DagboardSchema), searchMetadata: { singleValue: { description: 'Closing prices' }, multiValue: {} } }],
      settings: { user: { id: 'studio.settings', userSettings: fromJson(UserSettingsSchema, { siteAppearance: { styles: { gitRemote } } }) } },
    });
    const gitlab = decode((await writeRepo(contents('git@gitlab.com:team/finance/dagboards.git'))).get('README.md'));
    expect(gitlab).toBe(readmeText({ library: 'mine', repo: { host: 'gitlab.com', path: 'team/finance/dagboards' } }));
    expect(gitlab).toContain('(https://dagboard.ai/open?src=git:gitlab.com/team/finance/dagboards)');
    expect(gitlab).not.toContain('Prices');
    // Another host's has none, nor does a whole URL that isn't a repo's
    for (const remote of ['https://bitbucket.org/ada/dagboards', 'https://github.com/ada/dagboards/tree/main']) {
      expect(decode((await writeRepo(contents(remote))).get('README.md'))).not.toContain('](https://dagboard.ai/open');
    }
  });
});

describe("the user's settings, the workspace's part and the device's", () => {
  const settings = (json: JsonObject) => fromJson(UserSettingsSchema, json);
  const json = (userSettings: ReturnType<typeof settings>) => toJson(UserSettingsSchema, userSettings);
  const SHARED = { committedResults: ['D1'], gitRemote: 'https://github.com/ada/dagboards', workspaceLibrary: 'mine' };
  // Settings as a file an earlier release wrote holds them, the device's with the workspace's
  const FILE = {
    favourites: ['dashboard:_root._private.D1'], theme: 'dark', language: 'fr',
    siteAppearance: { colorScheme: 'dark', displayKeyboardShortcuts: true, styles: { tipsOff: true, spotlightResults: 'contextual', exportReminder: { lastExport: 'then' }, ...SHARED } },
  };

  it("are the favourites and the styles that keep the results kept, the remote and the library, for the workspace", () => {
    expect(json(sharedSettings(settings(FILE)))).toEqual({ favourites: FILE.favourites, siteAppearance: { styles: SHARED } });
    expect(json(sharedSettings(settings({ siteAppearance: { colorScheme: 'dark', styles: { tipsOff: true } } })))).toEqual({});
  });

  it("brought to a browser, take the workspace's part from the file and keep the browser's own device settings", () => {
    const own = settings({
      favourites: ['dashboard:_root._private.D9'], language: 'de',
      siteAppearance: { colorScheme: 'light', styles: { tipsOff: false, seenTips: ['home'], exportReminder: { lastExport: 'now' }, committedResults: ['D9'] } },
    });
    expect(json(withDeviceSettings(settings(FILE), own))).toEqual({
      favourites: FILE.favourites, theme: 'dark', language: 'de',
      siteAppearance: {
        colorScheme: 'light', displayKeyboardShortcuts: true,
        styles: { tipsOff: false, seenTips: ['home'], spotlightResults: 'contextual', exportReminder: { lastExport: 'now' }, ...SHARED },
      },
    });
  });

  it("brought to a browser without its own, take the file's device settings as starting values, but never its export reminder", () => {
    const styles: JsonObject = { ...FILE.siteAppearance.styles };
    delete styles.exportReminder;
    expect(json(withDeviceSettings(settings(FILE)))).toEqual({ ...FILE, siteAppearance: { ...FILE.siteAppearance, styles } });
  });

  it("brought to a browser, drop the workspace's part the file doesn't have, and keep the device's", () => {
    const own = settings({ favourites: ['a'], siteAppearance: { colorScheme: 'light', styles: { ...SHARED, tipsOff: true } } });
    expect(json(withDeviceSettings(settings({}), own))).toEqual({ siteAppearance: { colorScheme: 'light', styles: { tipsOff: true } } });
  });
});

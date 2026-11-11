import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Lockfile, LockfilePackage } from 'pyodide';
import { afterEach, describe, expect, it } from 'vitest';
import { BRIDGE_CORE_PATH, loadBridgeCore } from '../src/boot.ts';
import {
  ANALYTICS_PACKAGES, BRIDGE_CORE_PACKAGES, LIBRARY_PACKAGES, lockFile, missingFiles, PYODIDE_VERSION, SDISTS, TEST_PACKAGES, withDependencies,
} from '../src/packages.ts';

const dirs: string[] = [];

afterEach(() => {
  dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'bridge-core-pyodide-'));
  dirs.push(dir);
  return dir;
}

const version = (v: string) => v.split('.').map(Number);

describe("Pyodide's release", () => {
  const lock = lockFile();

  it('is the one the npm package is', () => {
    const npm = createRequire(import.meta.url)('pyodide/package.json') as { version: string };
    expect(npm.version).toBe(PYODIDE_VERSION);
  });

  it("runs the Python bridge_core needs (pyproject.toml's requires-python)", () => {
    const pyproject = readFileSync(join(BRIDGE_CORE_PATH[0], 'pyproject.toml'), 'utf8');
    const floor = /^requires-python = ">=(\d+)\.(\d+)"$/m.exec(pyproject)?.slice(1).map(Number);
    expect(floor).toBeDefined();
    const [major, minor] = version(lock.info.python);
    expect(major).toBe(floor![0]);
    expect(minor).toBeGreaterThanOrEqual(floor![1]);
  });

  it('has a protobuf that imports the generated *_pb2 modules', () => {
    // each module checks the runtime is no older than it; protobuf's runtime takes the gencode of
    // its own major version and of the one before (Pyodide's 7.x and faasd-worker's 6.x)
    const [major, minor] = version(lock.packages.protobuf.version);
    const folder = BRIDGE_CORE_PATH[1];
    const modules = readdirSync(folder).filter((f) => f.endsWith('_pb2.py'));
    expect(modules).toContain('faasd_pb2.py');
    for (const file of modules) {
      const generated = /^# Protobuf Python Version: (\S+)$/m.exec(readFileSync(join(folder, file), 'utf8'))?.[1];
      expect(generated, file).toBeDefined();
      const [gMajor, gMinor] = version(generated!);
      expect([gMajor, gMajor + 1], file).toContain(major);
      if (major === gMajor) {
        expect(minor, file).toBeGreaterThanOrEqual(gMinor);
      }
    }
  });

  it('has every package bridge-core and its tests need, with what they depend on', () => {
    const names = withDependencies(lock, [...BRIDGE_CORE_PACKAGES, ...TEST_PACKAGES]).map((p) => p.name);
    expect(names).toEqual(expect.arrayContaining(['numpy', 'pandas', 'protobuf', 'pytest', 'python-dateutil', 'pytz', 'six', 'pluggy']));
  });

  it("has micropip and the libraries' dependencies, networkx with matplotlib", () => {
    const names = withDependencies(lock, LIBRARY_PACKAGES).map((p) => p.name);
    expect(names).toEqual(expect.arrayContaining([
      'micropip', 'scipy', 'networkx', 'matplotlib', 'requests', 'urllib3', 'tzdata', 'python-calamine', 'pyarrow',
    ]));
  });

  it('keeps no standard library module apart, as earlier releases kept sqlite3', () => {
    expect(Object.values(lock.packages).filter((entry) => entry.package_type === 'cpython_module')).toEqual([]);
  });

  it('has the analytics libraries, statsmodels and scikit-learn, with no visualisation library', () => {
    const names = withDependencies(lock, ANALYTICS_PACKAGES).map((p) => p.name);
    expect(names).toEqual(expect.arrayContaining(['statsmodels', 'patsy', 'scikit-learn', 'joblib', 'threadpoolctl', 'scipy']));
    for (const left of ['matplotlib', 'bokeh', 'pillow']) {
      expect(names).not.toContain(left);
    }
  });

  it('has no build of the sdists the runner builds wheels of', () => {
    for (const { name, sha256 } of SDISTS) {
      expect(lock.packages[name], name).toBeUndefined();
      expect(sha256, name).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});

describe('withDependencies', () => {
  const entry = (name: string, depends: string[] = []) =>
    ({ name, version: '1', file_name: `${name}.whl`, sha256: '', depends }) as unknown as LockfilePackage;
  const lock = {
    packages: { a: entry('a', ['b']), b: entry('b', ['c', 'a']), c: entry('c'), d: entry('d') },
  } as unknown as Lockfile;

  it('adds what packages depend on, once, sorted by name', () => {
    expect(withDependencies(lock, ['b', 'a']).map((p) => p.name)).toEqual(['a', 'b', 'c']);
  });

  it("fails for a package the release doesn't have", () => {
    expect(() => withDependencies(lock, ['a', 'e'])).toThrow('Pyodide has no package e');
  });
});

describe('missingFiles', () => {
  const sha = (text: string) => createHash('sha256').update(text).digest('hex');
  const entry = (file: string, text: string) => ({ file_name: file, sha256: sha(text) }) as LockfilePackage;

  it('lists the files that are absent or differ from the lock', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'ok.whl'), 'ok');
    writeFileSync(join(dir, 'changed.whl'), 'changed');
    const packages = [entry('ok.whl', 'ok'), entry('changed.whl', 'original'), entry('absent.whl', 'absent')];
    await expect(missingFiles(dir, packages)).resolves.toEqual(['changed.whl', 'absent.whl']);
  });
});

describe('loadBridgeCore', () => {
  it('fails without the packages, before it starts Pyodide or changes the time zone', async () => {
    const tz = process.env.TZ;
    await expect(loadBridgeCore({ packageDir: tempDir() })).rejects.toThrow('run npm run fetch --workspace @microquant/bridge-core-pyodide');
    expect(process.env.TZ).toBe(tz);
  });
});

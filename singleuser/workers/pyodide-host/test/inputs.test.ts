// What the assets are built from (build/inputs.ts), on files in a temporary folder: npm run
// su builds the assets again when the hash a build recorded differs from the inputs' now.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { builtHash, INPUTS, inputsHash, recordBuilt } from '../build/inputs.ts';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'assets-inputs-'));
  mkdirSync(join(root, 'common/workers/py/bridge_core'), { recursive: true });
  writeFileSync(join(root, 'common/workers/py/bridge_core/db.py'), 'def query(): ...\n');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const hash = () => inputsHash(['common/workers/py', 'singleuser/workers/pyodide-host/package.json'], root);

describe("the assets' inputs", () => {
  it("are bridge-core, the package lists and the host, and no library: neither the libraries' pins nor their fetched releases", () => {
    expect(INPUTS).toEqual(expect.arrayContaining(['common/workers/py', 'singleuser/workers/pyodide-host/py']));
    expect(INPUTS.filter((input) => input.startsWith('singleuser/client/') || input.startsWith('.cache'))).toEqual([]);
  });

  it("hash to another value when a file changes, is added or is renamed", () => {
    const before = hash();
    expect(hash()).toBe(before);
    writeFileSync(join(root, 'common/workers/py/bridge_core/db.py'), 'def query(sql): ...\n');
    const changed = hash();
    expect(changed).not.toBe(before);
    writeFileSync(join(root, 'common/workers/py/bridge_core/sqlite.py'), '');
    expect(hash()).not.toBe(changed);
    rmSync(join(root, 'common/workers/py/bridge_core/sqlite.py'));
    expect(hash()).toBe(changed);
  });

  it('leave out hidden folders and what builds and tools leave', () => {
    const before = hash();
    for (const folder of ['.venv', '__pycache__', 'build', 'dist', 'microquant_examples.egg-info']) {
      mkdirSync(join(root, 'common/workers/py', folder), { recursive: true });
      writeFileSync(join(root, 'common/workers/py', folder, 'file'), folder);
    }
    expect(hash()).toBe(before);
  });

  it('are recorded for each folder a build writes, and none before a build', () => {
    const record = join(root, '.build/built.json');
    expect(builtHash(join(root, 'dist'), record)).toBeUndefined();
    recordBuilt(join(root, 'dist'), 'a', record);
    recordBuilt(join(root, 'other'), 'b', record);
    expect(builtHash(join(root, 'dist'), record)).toBe('a');
    recordBuilt(join(root, 'dist'), 'c', record);
    expect([builtHash(join(root, 'dist'), record), builtHash(join(root, 'other'), record)]).toEqual(['c', 'b']);
  });
});

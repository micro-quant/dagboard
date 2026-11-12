// The layout of a library's folder that the libraries' runner reads: format 3's pyproject.toml, or
// a format-4 workspace's settings.json and pyenv.json, with the requirements and sdists each names.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { NewerFormatError, RepoLayoutError } from '@microquant/contracts/repo-layout';
import { afterEach, describe, expect, it } from 'vitest';
import { sdistsOf } from '../src/library.ts';
import { libraryLayout, pyenvRequirements } from '../src/workspace.ts';

let root = '';

afterEach(() => {
  if (root !== '') rmSync(root, { recursive: true, force: true });
  root = '';
});

function folder(files: Record<string, string>): string {
  root = mkdtempSync(join(tmpdir(), 'library-layout-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const PYPROJECT = '[project]\nname = "lab"\nversion = "1.0.0"\ndependencies = ["ta>=0.11.0"]\n\n[tool.bricks]\nname = "lab"\n';
const SETTINGS = '{"format": 4, "version": "1.0.0", "library": {"python": "lab"}}';
const PYENV = '{"format": 4, "packages": {"numpy": ">=2.1.2", "ta": "*"}, "browserExclude": ["web"]}';

describe('libraryLayout', () => {
  it("reads format 3's pyproject.toml", () => {
    expect(libraryLayout(folder({ 'pyproject.toml': PYPROJECT, 'lab/__init__.py': '' }))).toEqual({ format: 3, pyproject: PYPROJECT });
    rmSync(root, { recursive: true, force: true });
    // A lock of format 3 says so, whatever else the folder has
    const locked = folder({ 'pyproject.toml': PYPROJECT, '.dagboard/lock.json': '{"format": 3}', 'logicbricks/python/lab/__init__.py': '' });
    expect(libraryLayout(locked).format).toBe(3);
  });

  it("reads a format-4 workspace's library, named by settings.json, with pyenv.json's declaration", () => {
    const workspace = folder({ 'settings.json': SETTINGS, 'pyenv.json': PYENV, 'logicbricks/python/lab/__init__.py': '', 'pyproject.toml': '[tool.ruff]\n' });
    expect(libraryLayout(workspace)).toEqual({ format: 4, library: 'lab', root: join(workspace, 'logicbricks/python'), pyenv: JSON.parse(PYENV) });
  });

  it('takes a workspace without settings.json or pyenv.json by their defaults', () => {
    const workspace = folder({ 'logicbricks/python/workspace/__init__.py': '', '.dagboard/lock.json': '{"format": 4}' });
    expect(libraryLayout(workspace)).toEqual({ format: 4, library: 'workspace', root: join(workspace, 'logicbricks/python'), pyenv: { format: 4 } });
  });

  it("refuses a workspace without its library's package, a newer format, and what the schemas refuse", () => {
    expect(() => libraryLayout(folder({ 'settings.json': SETTINGS }))).toThrow("has no Python library lab: logicbricks/python/lab/__init__.py isn't there");
    rmSync(root, { recursive: true, force: true });
    expect(() => libraryLayout(folder({ '.dagboard/lock.json': '{"format": 5}' }))).toThrow(NewerFormatError);
    rmSync(root, { recursive: true, force: true });
    expect(() => libraryLayout(folder({ 'pyenv.json': '{"format": 4, "packages": {"ta": "0.11"}}', 'logicbricks/python/workspace/__init__.py': '' })))
      .toThrow(RepoLayoutError);
    rmSync(root, { recursive: true, force: true });
    expect(() => libraryLayout(folder({ 'README.md': '' }))).toThrow("has neither a pyproject.toml nor a format-4 workspace's settings.json");
  });
});

describe("a library's requirements and sdists", () => {
  const sdists = [{ name: 'ta', version: '0.11.0', sha256: 'a' }, { name: 'other', version: '1', sha256: 'b' }];

  it("are pyenv.json's packages with their floors, in format 4", () => {
    expect(pyenvRequirements(JSON.parse(PYENV))).toEqual(['numpy>=2.1.2', 'ta']);
    expect(pyenvRequirements({ format: 4 })).toEqual([]);
    expect(sdistsOf({ format: 4, library: 'lab', root: '/', pyenv: JSON.parse(PYENV) }, sdists)).toEqual([sdists[0]]);
    expect(sdistsOf({ format: 4, library: 'lab', root: '/', pyenv: { format: 4 } }, sdists)).toEqual([]);
  });

  it("are pyproject.toml's dependencies, in format 3", () => {
    expect(sdistsOf({ format: 3, pyproject: PYPROJECT }, sdists)).toEqual([sdists[0]]);
  });
});

// The repo layout's names that the app and the account service both write: a
// dagboard's file and a brick's, the titles the dagboards' file names give back, and the
// pyproject.toml that names the workspace's library, the lock's pinned commits, and the
// environment releases a lock pins and a library requires. The app's bundles test the whole layout.
import { describe, expect, it } from 'vitest';
import {
  brickOfPath, brickPath, compareEnvironmentReleases, dgbPath, fileName, hasBricksTable, isEnvironmentRelease, modulePath, newestEnvironmentRelease, pinnedCommitsJson, pyprojectText, readPinnedCommits, readPyproject, RepoLayoutError, resultsPath, titleOfDgbName,
  withLibraries, withLibraryName,
} from '../src/repo-layout.ts';

const SHA = '3f2a9c1e5b7d4a6f8e0c2b4d6a8f0e1c3b5d7f9a';
const OLDER = '0b1d3f5a7c9e2b4d6f8a0c2e4b6d8f0a1c3e5b7d';
// A commit only a workspace has
const LOCAL = '0a2c4e6f8b0d1f3a5c7e9b1d3f5a7c9e0b2d4f6a';

describe('the repo layout', () => {
  it("names a dagboard's files by its title, and a brick's by its module path in the library's package", () => {
    expect(dgbPath('Prices / EU')).toBe('dagboards/Prices %2F EU.dgb');
    expect(resultsPath('Prices')).toBe('dagboards/Prices.results.json');
    expect(brickPath('workspace', 'txt.upper case')).toBe('workspace/txt/upper%20case.py');
    expect(fileName('.hidden')).toBe('%2Ehidden');
    expect(brickOfPath('workspace/txt/upper%20case.py'.slice('workspace/'.length))).toBe('txt.upper case');
    expect(brickOfPath('txt/__init__.py')).toBeUndefined();
    expect(() => modulePath('txt..x')).toThrow(RepoLayoutError);
  });

  it("gives back the title of a dagboard's file name, and none for another file", () => {
    expect(titleOfDgbName('Prices %2F EU.dgb')).toBe('Prices / EU');
    expect(titleOfDgbName('Prices.results.json')).toBeUndefined();
    expect(titleOfDgbName('Prices/EU.dgb')).toBeUndefined();
    expect(titleOfDgbName('.dgb')).toBeUndefined();
  });

  it("reads the library a pyproject.toml names, and writes one", () => {
    expect(readPyproject(pyprojectText('research'))).toEqual({ name: 'research', browserExclude: [], packages: [] });
    expect(readPyproject('[tool.bricks]\nname = "lab"\npackages = [\n  "scipy",\n  "scikit-learn",\n]\n').packages).toEqual(['scipy', 'scikit-learn']);
    expect(() => readPyproject('[tool.bricks]\nname = "lab"\npackages = ["scipy>=1"]\n'))
      .toThrow(new RepoLayoutError('pyproject.toml: [tool.bricks] packages should list packages by name, such as "scipy"'));
    expect(readPyproject(withLibraryName(pyprojectText('research'), 'lab')).name).toBe('lab');
    expect(() => readPyproject('[project]\nname = "x"\n')).toThrow(new RepoLayoutError('pyproject.toml has no [tool.bricks] name'));
  });

  it('renames the library in the one [tool.bricks] table, so the file stays TOML', () => {
    // A table without a name gets one under its header, not a second [tool.bricks], which TOML refuses
    expect(withLibraryName('[tool.bricks]\npackages = ["scipy"]\n\n[tool.ruff]\nline-length = 100\n', 'lab'))
      .toBe('[tool.bricks]\nname = "lab"\npackages = ["scipy"]\n\n[tool.ruff]\nline-length = 100\n');
    expect(withLibraryName('[project]\r\nname = "p"\r\n\r\n[tool.bricks]\r\n', 'lab')).toBe('[project]\r\nname = "p"\r\n\r\n[tool.bricks]\r\nname = "lab"\r\n');
    // A triple-quoted name that closes on its line is read, and replaced whole
    expect(readPyproject('[tool.bricks]\nname = """research"""\n').name).toBe('research');
    expect(readPyproject("[tool.bricks]\nname = '''research'''\n").name).toBe('research');
    expect(withLibraryName('[project]\nname = """research"""\n\n[tool.bricks]\nname = """research""" # the package\n', 'lab'))
      .toBe('[project]\nname = "lab"\n\n[tool.bricks]\nname = "lab" # the package\n');
    expect(() => readPyproject('[tool.bricks]\nname = """research\n"""\n')).toThrow(new RepoLayoutError('pyproject.toml has no [tool.bricks] name'));
    // A file without the table still gets one at its end
    expect(withLibraryName('[project]\nname = "p"\n', 'lab')).toBe('[project]\nname = "p"\n\n[tool.bricks]\nname = "lab"\n');
  });

  it('tells a pyproject.toml with a [tool.bricks] table, as a workspace has, from a Python project\'s', () => {
    expect(hasBricksTable(pyprojectText('research'))).toBe(true);
    expect(hasBricksTable('[project]\nname = "x"\n\n[ tool . bricks ]  # the library\n')).toBe(true);
    expect(hasBricksTable('[project]\nname = "x"\n\n[tool.bricks.extra]\nname = "y"\n')).toBe(false);
    expect(hasBricksTable('[project]\nname = "bricks"\n# [tool.bricks]\n')).toBe(false);
  });

  it('reads a table header with quoted parts as TOML does, so its keys are never [tool.bricks]\'s', () => {
    // The keys under a quoted header belong to its table, not to the [tool.bricks] above it
    expect(readPyproject('[tool.bricks]\nname = "research"\n\n[tool.hatch.build.targets."wheel"]\npackages = ["src/research"]\n'))
      .toEqual({ name: 'research', browserExclude: [], packages: [] });
    expect(readPyproject("[tool.bricks]\nname = \"research\"\n\n[ tool . 'my.tool' ] # its own\nname = \"other\"\n").name).toBe('research');
    // A quoted part that is a bare key is that key; one with a dot names another table
    expect(readPyproject('[tool."bricks"]\nname = "research"\n').name).toBe('research');
    expect(hasBricksTable('[ "tool" . \'bricks\' ]\n')).toBe(true);
    expect(hasBricksTable('["tool.bricks"]\nname = "research"\n')).toBe(false);
    expect(readPyproject('[tool.bricks]\nname = "research"\n["tool.bricks"]\nname = "other"\n').name).toBe('research');
    expect(withLibraryName('[tool."bricks"]\nname = "research"\n', 'lab')).toBe('[tool."bricks"]\nname = "lab"\n');
  });

  it("reads the environment release a library requires, and orders releases by year, month and number", () => {
    expect(readPyproject('[tool.bricks]\nname = "lab"\nrequires-environment = "py-2026.11"\n').requiresEnvironment).toBe('py-2026.11');
    expect(readPyproject(pyprojectText('lab'))).not.toHaveProperty('requiresEnvironment');
    for (const bad of ['"2026.11"', '"py-2026.13"', '["py-2026.11"]']) {
      expect(() => readPyproject(`[tool.bricks]\nname = "lab"\nrequires-environment = ${bad}\n`))
        .toThrow(new RepoLayoutError('pyproject.toml: [tool.bricks] requires-environment should name an environment release, such as "py-2026.10"'));
    }
    expect(['py-2026.10', 'py-2026.10.1', 'py-2027.01'].every(isEnvironmentRelease)).toBe(true);
    expect(['py-2026.1', 'py-2026.10.0', 'pyodide-2026.10', 'py-2026.00'].some(isEnvironmentRelease)).toBe(false);
    const sorted = ['py-2027.01', 'py-2026.10.2', 'py-2026.10', 'py-2026.11', 'py-2026.10.10'].sort(compareEnvironmentReleases);
    expect(sorted).toEqual(['py-2026.10', 'py-2026.10.2', 'py-2026.10.10', 'py-2026.11', 'py-2027.01']);
    expect(newestEnvironmentRelease(sorted)).toBe('py-2027.01');
    expect(newestEnvironmentRelease([])).toBeUndefined();
    expect(() => compareEnvironmentReleases('py-2026.10', 'latest')).toThrow(RepoLayoutError);
  });

  it("keeps the lock's pinned commits by repo and commit, each with its tag and tree, and a local one's branch and base, and reads them back unchanged", () => {
    const pins = pinnedCommitsJson([
      { repo: 'gitlab.com/acme/team/rates', commit: SHA },
      { repo: 'github.com/acme/rates', commit: SHA, tag: 'v1.2.0', tree: OLDER },
      { repo: 'github.com/acme/rates', commit: OLDER, tag: 'v1.1.0' },
      { repo: 'github.com/acme/rates', commit: LOCAL, tree: OLDER, local: true, branch: 'rates-pricing', base: { commit: OLDER, tree: SHA } },
    ]);
    expect(pins).toEqual([
      { repo: 'github.com/acme/rates', commit: LOCAL, tree: OLDER, local: true, branch: 'rates-pricing', base: { commit: OLDER, tree: SHA } },
      { repo: 'github.com/acme/rates', commit: OLDER, tag: 'v1.1.0' },
      { repo: 'github.com/acme/rates', commit: SHA, tag: 'v1.2.0', tree: OLDER },
      { repo: 'gitlab.com/acme/team/rates', commit: SHA },
    ]);
    expect(readPinnedCommits(JSON.parse(JSON.stringify(pins)))).toEqual(pins);
    expect(readPinnedCommits()).toEqual([]);
  });

  it("refuses a pin that isn't a repo's commit on GitHub or GitLab, an empty tag, or a commit pinned twice", () => {
    expect(() => pinnedCommitsJson([{ repo: 'example.com/acme/rates', commit: SHA }])).toThrow(/isn't a repo on GitHub or GitLab/u);
    expect(() => pinnedCommitsJson([{ repo: 'github.com/acme/rates', commit: SHA.slice(0, 7) }])).toThrow(/isn't a commit's full hash/u);
    expect(() => pinnedCommitsJson([{ repo: 'github.com/acme/rates', commit: 'v1.2.0' }])).toThrow(/isn't a commit's full hash/u);
    expect(() => pinnedCommitsJson([{ repo: 'github.com/acme/rates', commit: SHA, tag: ' ' }])).toThrow(/its tag is empty/u);
    expect(() => pinnedCommitsJson([{ repo: 'github.com/acme/rates', commit: SHA }, { repo: 'github.com/acme/rates', commit: SHA, tag: 'v1' }])).toThrow(/twice/u);
    expect(() => readPinnedCommits({})).toThrow(RepoLayoutError);
    expect(() => readPinnedCommits([{ repo: 'github.com/acme/rates', commit: SHA, tag: 1 }])).toThrow(new RepoLayoutError('the lock\'s commits[0] must be {"repo", "commit", "tag"?, "tree"?, "local"?: true, "branch"?, "base"?: {"commit", "tree"}, "library"?}'));
    expect(() => readPinnedCommits([{ repo: 'github.com/acme/rates', commit: SHA, local: false }])).toThrow(RepoLayoutError);
    expect(() => pinnedCommitsJson([{ repo: 'github.com/acme/rates', commit: SHA, tree: 'main' }])).toThrow(/isn't a tree's full hash/u);
    expect(() => pinnedCommitsJson([{ repo: 'github.com/acme/rates', commit: SHA, branch: 'rates-pricing' }])).toThrow(/only a local commit/u);
    expect(() => pinnedCommitsJson([{ repo: 'github.com/acme/rates', commit: SHA, local: true, base: { commit: OLDER, tree: 'main' } }])).toThrow(/its base/u);
    expect(() => readPinnedCommits([{ repo: 'github.com/acme/rates', commit: SHA, local: true, base: OLDER }])).toThrow(RepoLayoutError);
  });

  it("keeps each library's one commit in the lock, and refuses a library given two commits or a name that isn't one", () => {
    const pins = pinnedCommitsJson([{ repo: 'github.com/acme/rates', commit: SHA, tag: 'v1.2.0', library: 'rates' }, { repo: 'github.com/acme/rates', commit: OLDER }]);
    expect(pins).toEqual([{ repo: 'github.com/acme/rates', commit: OLDER }, { repo: 'github.com/acme/rates', commit: SHA, tag: 'v1.2.0', library: 'rates' }]);
    expect(readPinnedCommits(JSON.parse(JSON.stringify(pins)))).toEqual(pins);
    expect(() => pinnedCommitsJson([{ repo: 'github.com/acme/rates', commit: SHA, library: 'rates' }, { repo: 'github.com/ada/rates', commit: OLDER, library: 'rates' }]))
      .toThrow('the lock gives the library rates two commits');
    expect(() => pinnedCommitsJson([{ repo: 'github.com/acme/rates', commit: SHA, library: 'acme.rates' }])).toThrow(/must be a Python identifier/u);
    expect(() => readPinnedCommits([{ repo: 'github.com/acme/rates', commit: SHA, library: 1 }])).toThrow(RepoLayoutError);
  });

  it("gives a library its one pinned commit, keeps the previous lock's while it's pinned, and gives none to one pinned twice or named as another", () => {
    const rates = { repo: 'github.com/acme/rates', commit: SHA };
    const older = { repo: 'github.com/acme/rates', commit: OLDER };
    const fork = { repo: 'github.com/ada/rates', commit: LOCAL };
    const stats = { repo: 'gitlab.com/acme/stats', commit: OLDER };
    const names = new Map([[`${rates.repo}@${SHA}`, 'rates'], [`${older.repo}@${OLDER}`, 'rates'], [`${fork.repo}@${LOCAL}`, 'rates'], [`${stats.repo}@${OLDER}`, 'stats']]);
    expect(withLibraries([rates, stats], names)).toEqual([{ ...rates, library: 'rates' }, { ...stats, library: 'stats' }]);
    // Two commits of one library, or one from a fork, give it none, unless the previous lock gave it one of them
    expect(withLibraries([rates, older, stats], names)).toEqual([rates, older, { ...stats, library: 'stats' }]);
    expect(withLibraries([rates, fork], names)).toEqual([rates, fork]);
    expect(withLibraries([rates, older, fork], names, { previous: [{ ...older, library: 'rates' }] })).toEqual([rates, { ...older, library: 'rates' }, fork]);
    // A previous commit no longer pinned leaves the library to the one that is
    expect(withLibraries([rates], names, { previous: [{ ...older, library: 'rates' }] })).toEqual([{ ...rates, library: 'rates' }]);
    // A name the app's or the workspace's library has, or a commit whose library isn't known, gets none
    expect(withLibraries([rates, stats], names, { taken: ['stats'] })).toEqual([{ ...rates, library: 'rates' }, stats]);
    expect(withLibraries([rates, stats], names, { previous: [{ ...stats, library: 'stats' }], taken: ['stats'] })).toEqual([{ ...rates, library: 'rates' }, stats]);
    expect(withLibraries([{ ...rates, library: 'rates' }], new Map())).toEqual([rates]);
  });
});

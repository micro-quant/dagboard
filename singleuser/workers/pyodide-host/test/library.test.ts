// The default library's release (build/library.ts): the pins it comes from, and, on files in a
// temporary folder, the libraries it holds, where its samples are, its R libraries, and the
// default sources' repos laid out from it, with each Python library's description where a repo
// keeps none.

import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  defaultSourceRepos, descriptionPath, LIBRARY_RELEASE, libraryFolders, pinnedRelease, plannedRLibraries, readPins, releasedLibraries, releasedRLibraries,
  releasedSamples, type ReleaseSource, rLibraryFolder, type TreeSource,
} from '../build/library.ts';

let root: string;
let source: TreeSource;

const library = (name: string, version: string) => {
  mkdirSync(join(root, 'py', name), { recursive: true });
  writeFileSync(join(root, 'py', name, 'pyproject.toml'), `[project]\nname = "microquant-${name}"\nversion = "${version}"\n\n[tool.bricks]\nname = "${name}"\n`);
};

const rLibrary = (version: string, name = 'rlib') => {
  mkdirSync(join(root, 'r', name, 'R'), { recursive: true });
  mkdirSync(join(root, 'r', name, 'inst', 'bricks'), { recursive: true });
  writeFileSync(join(root, 'r', name, 'DESCRIPTION'), `Package: ${name}\nVersion: ${version}\n`);
  writeFileSync(join(root, 'r', name, 'R', 'scale.R'), 'scale_by <- function(x, k) x * k\n');
  writeFileSync(join(root, 'r', name, 'inst', 'bricks', 'fit.R'), 'handle <- function(x) x\n');
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'library-release-'));
  source = { kind: 'tree', root, samples: root };
  library('examples', '2026.10.1');
  library('brickutils', '2026.10.1');
  mkdirSync(join(root, 'py', 'notes'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("the default library's release", () => {
  it("comes from the releases that the app's default-sources.json pins, each by its archive's SHA-256", () => {
    expect(LIBRARY_RELEASE).toEqual(pinnedRelease());
    expect(LIBRARY_RELEASE.kind).toBe('release');
    expect((LIBRARY_RELEASE as ReleaseSource).archives).toEqual(readPins().map(({ name, repo, ref, sha256 }) => ({ name, repo, ref, sha256 })));
    expect(releasedSamples().startsWith(`${LIBRARY_RELEASE.root}/`)).toBe(true);
    expect(releasedSamples(source)).toBe(root);
  });

  it('holds each folder with a pyproject.toml, by name, at the version it carries', () => {
    expect(releasedLibraries(source)).toEqual([
      { name: 'brickutils', distribution: 'microquant-brickutils', version: '2026.10.1', source: join(root, 'py', 'brickutils') },
      { name: 'examples', distribution: 'microquant-examples', version: '2026.10.1', source: join(root, 'py', 'examples') },
    ]);
    writeFileSync(join(root, 'py', 'examples', 'pyproject.toml'), '[project]\nname = "microquant-examples"\nversion = "2026.10.1"\n');
    expect(() => releasedLibraries(source)).toThrow("pyproject.toml's [tool.bricks] table has no name");
  });

  it("holds the R libraries in r/, at the libraries' version", () => {
    expect(releasedRLibraries(source)).toEqual([]);
    expect(plannedRLibraries(source)).toEqual([]);
    rLibrary('2026.10.1');
    expect(plannedRLibraries(source)).toEqual([{ name: 'rlib', version: '2026.10.1' }]);
    expect(releasedRLibraries(source).map(({ name, version, bricks }) => [name, version, bricks.map(({ path }) => path)])).toEqual([['rlib', '2026.10.1', ['fit']]]);
    rLibrary('0.1.0');
    expect(() => releasedRLibraries(source)).toThrow("The library's release is 2026.10.1, but its R libraries carry rlib 0.1.0");
  });

  it('finds a library in a folder of its own that holds it in both languages, <name>/py and <name>/r', () => {
    rLibrary('2026.10.1', 'rexamples');
    renameSync(join(root, 'py', 'examples'), join(root, 'examples-py'));
    renameSync(join(root, 'r', 'rexamples'), join(root, 'examples-r'));
    mkdirSync(join(root, 'examples'));
    renameSync(join(root, 'examples-py'), join(root, 'examples', 'py'));
    renameSync(join(root, 'examples-r'), join(root, 'examples', 'r'));
    expect(libraryFolders(root, 'py')).toEqual([join(root, 'py', 'brickutils'), join(root, 'examples', 'py')]);
    expect(libraryFolders(root, 'r')).toEqual([join(root, 'examples', 'r')]);
    expect(releasedLibraries(source).map(({ name, source: folder }) => [name, folder])).toEqual([
      ['brickutils', join(root, 'py', 'brickutils')], ['examples', join(root, 'examples', 'py')],
    ]);
    expect(plannedRLibraries(source)).toEqual([{ name: 'rexamples', version: '2026.10.1' }]);
    expect(releasedRLibraries(source).map(({ name }) => name)).toEqual(['rexamples']);
    expect(rLibraryFolder('rexamples', source)).toBe(join(root, 'examples', 'r'));
    expect(() => rLibraryFolder('rlib', source)).toThrow("The library's release has no R library rlib");
  });

  it("lays out the default sources' repos: a library alone at its top, and the samples' Python and R libraries and dagboards in folders, each with its description", () => {
    rLibrary('2026.10.1', 'rexamples');
    mkdirSync(join(root, 'py', 'brickutils', 'brickutils'));
    writeFileSync(join(root, 'py', 'brickutils', 'brickutils', '__init__.py'), '');
    mkdirSync(join(root, 'py', 'brickutils', '__pycache__'));
    writeFileSync(join(root, 'py', 'brickutils', '__pycache__', 'x.pyc'), '');
    mkdirSync(join(root, 'dagboards'));
    writeFileSync(join(root, 'dagboards', 'index.json'), '{"samples": []}\n');
    const pins = join(root, 'default-sources.json');
    writeFileSync(pins, JSON.stringify({
      format: 'default-sources/2',
      sources: [
        { name: 'brickutils', title: 'brickutils', repo: 'github.com/example/brickutils', ref: 'v1.0.0', libraries: ['brickutils'] },
        { name: 'examples', title: 'Samples', repo: 'github.com/example/samples', ref: 'v1.0.0', libraries: ['examples', 'rexamples'] },
      ],
    }));
    const asked: string[][] = [];
    const describe = (only: ReadonlySet<string>) => {
      asked.push([...only].sort());
      return new Map([...only].map((name) => [name, `{"name":"${name}"}\n`]));
    };
    const repos = defaultSourceRepos(source, { file: pins, describe });
    const text = (name: string, path: string) => new TextDecoder().decode(repos.get(name)!.get(path));
    expect([...repos.get('brickutils')!.keys()].sort()).toEqual([descriptionPath('brickutils'), 'brickutils/__init__.py', 'pyproject.toml']);
    expect([...repos.get('examples')!.keys()].sort()).toEqual([
      descriptionPath('examples'), 'dagboards/index.json', 'py/pyproject.toml', 'r/DESCRIPTION', 'r/R/scale.R', 'r/inst/bricks/fit.R',
    ]);
    expect(text('examples', descriptionPath('examples'))).toBe('{"name":"examples"}\n');
    expect(asked).toEqual([['brickutils', 'examples']]);

    writeFileSync(pins, JSON.stringify({
      format: 'default-sources/2', sources: [{ name: 'all', title: 'All', repo: 'github.com/example/all', ref: 'v1.0.0', libraries: ['brickutils', 'examples'] }],
    }));
    expect(() => defaultSourceRepos(source, { file: pins, describe })).toThrow("The default source all holds brickutils, examples, which the library's release doesn't hold as one Python library and one R library at most");
  });
});

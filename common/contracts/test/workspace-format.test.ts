// Workspace format 4: the JSON Schemas of settings.json, pyenv.json and renv.json against valid
// and invalid files, their readers, the declarations read from format 3's pyproject.toml and an R
// package's DESCRIPTION, the detection of a listing's format, the layout that finds a
// workspace's parts in either format, and the reader of its library, settings and declarations.
import { describe, expect, it } from 'vitest';
import { WORKSPACE_LIBRARY } from '../src/dgb.ts';
import { schemaProblems, supportedKeywords, type JsonSchema } from '../src/json-schema.ts';
import {
  DEFAULT_PYTHON_LIBRARY, dependencyFloors, detectFormat, isEnvironmentRelease, libraryNames, NewerFormatError, normalizedPackageName, pyenvSchema,
  pyprojectEnvironment, pyprojectText, pythonBrickPath, readLayout, readPyenv, readRenv, readSettings, renvOfRequirements, renvSchema, RepoLayoutError,
  settingsSchema, WIDGETS_FOLDER, workspaceLayout,
} from '../src/repo-layout.ts';
import { REPO_WIDGETS } from '../src/widget-packages.ts';
import shared from './fixtures/workspace-format.json' with { type: 'json' };

const schemas: [string, JsonSchema][] = [['settings', settingsSchema], ['pyenv', pyenvSchema], ['renv', renvSchema]];

// The keywords a schema uses, walking its subschemas
function keywordsOf(schema: unknown, found = new Set<string>()): Set<string> {
  if (typeof schema !== 'object' || schema === null) return found;
  for (const [key, sub] of Object.entries(schema)) {
    found.add(key);
    if (key === 'properties') Object.values(sub as object).forEach((s) => keywordsOf(s, found));
    else if (['items', 'additionalProperties', 'propertyNames'].includes(key)) keywordsOf(sub, found);
  }
  return found;
}

function thrown(f: () => unknown): Error {
  try {
    f();
  } catch (err) {
    return err as Error;
  }
  throw new Error('nothing was thrown');
}

// The two library repos' files, as format 4 has them
const brickutilsSettings = { format: 4, name: 'brickutils', version: '1.5.0', library: { python: 'brickutils' } };
const brickutilsPyenv = { format: 4, release: 'py-2026.10', python: '>=3.11', packages: { numpy: '>=2.1.2', pandas: '>=2.2.3', requests: '>=2.32.3' }, browserExclude: [] };
const samplesSettings = { format: 4, name: 'Samples', version: '1.5.0', library: { python: 'examples', r: 'rexamples' } };
const samplesRenv = { format: 4, release: 'py-2026.10', r: '>=4.4', packages: { survival: '*', MASS: '*', nlme: '*' } };

describe("the format's JSON Schemas", () => {
  it.each(schemas)('%s is a draft 2020-12 schema of the validator\'s keywords, and propertyNames, which its reader checks', (_, schema) => {
    expect(schema).toMatchObject({ $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object', required: ['format'] });
    expect([...keywordsOf(schema)].filter((k) => !supportedKeywords.includes(k) && k !== 'propertyNames')).toEqual([]);
    expect((schema as { properties: { format: unknown } }).properties.format).toMatchObject({ const: 4 });
  });

  it('take the library repos\' files, and a file with only its format', () => {
    for (const [, schema] of schemas) expect(schemaProblems(schema, { format: 4 })).toEqual([]);
    expect(schemaProblems(settingsSchema, brickutilsSettings)).toEqual([]);
    expect(schemaProblems(settingsSchema, samplesSettings)).toEqual([]);
    expect(schemaProblems(pyenvSchema, brickutilsPyenv)).toEqual([]);
    expect(schemaProblems(renvSchema, samplesRenv)).toEqual([]);
    expect(schemaProblems(settingsSchema, {
      format: 4, description: 'Research', appearance: { theme: 'dark' }, favourites: ['dagboard:Prices'], keepResults: ['Prices'], remote: 'https://github.com/acme/research',
    })).toEqual([]);
  });

  it('refuse a file without its format, or of another', () => {
    for (const [, schema] of schemas) {
      expect(schemaProblems(schema, {}).map((p) => p.message)).toEqual(['Must have the property "format"']);
      expect(schemaProblems(schema, { format: 3 }).map((p) => p.keyword)).toEqual(['const']);
    }
  });

  it("refuse settings that break a field's rule", () => {
    const bad: Record<string, unknown>[] = [
      { name: '' }, { name: 'x'.repeat(101) }, { description: 'x'.repeat(1001) }, { version: '1.5' }, { version: '01.5.0' },
      { library: { python: 'my-lib' } }, { library: { python: '1lib' } }, { library: { r: 'r_lib' } }, { library: 'brickutils' },
      { appearance: [] }, { favourites: ['Prices'] }, { keepResults: [1] }, { remote: 1 },
    ];
    for (const fields of bad) expect(schemaProblems(settingsSchema, { format: 4, ...fields }), JSON.stringify(fields)).not.toEqual([]);
  });

  it("refuse environments that break a field's rule", () => {
    const badPython: Record<string, unknown>[] = [
      { release: 'py-2026.13' }, { release: '2026.10' }, { python: '3.11' }, { python: '>=3' }, { packages: { scipy: '1.0' } },
      { packages: { scipy: '>=' } }, { packages: { scipy: '<2' } }, { packages: ['scipy'] }, { browserExclude: ['a..b'] }, { browserExclude: 'a' },
    ];
    for (const fields of badPython) expect(schemaProblems(pyenvSchema, { format: 4, ...fields }), JSON.stringify(fields)).not.toEqual([]);
    const badR: Record<string, unknown>[] = [{ release: 'r-2026.10' }, { r: '4.4' }, { r: '>=4' }, { packages: { MASS: '>=7.3a' } }, { packages: { MASS: 7 } }];
    for (const fields of badR) expect(schemaProblems(renvSchema, { format: 4, ...fields }), JSON.stringify(fields)).not.toEqual([]);
  });

  it("name environment releases as the lock's do", () => {
    const pattern = (schema: JsonSchema) => new RegExp((schema as { properties: { release: { pattern: string } } }).properties.release.pattern, 'u');
    for (const name of ['py-2026.10', 'py-2026.10.1', 'py-2026.01', 'py-2026.00', 'py-2026.10.0', 'py-26.10', 'py-2026.10.1234567']) {
      expect(pattern(pyenvSchema).test(name), name).toBe(isEnvironmentRelease(name));
      expect(pattern(renvSchema).test(name), name).toBe(isEnvironmentRelease(name));
    }
  });
});

describe("the format's readers", () => {
  it('read a file as its object, keeping the keys they don\'t know', () => {
    const settings = readSettings(JSON.stringify({ ...samplesSettings, later: { kept: true }, library: { ...samplesSettings.library, julia: 'jl' } }));
    expect(settings).toEqual({ ...samplesSettings, later: { kept: true }, library: { python: 'examples', r: 'rexamples', julia: 'jl' } });
    expect(readPyenv(new TextEncoder().encode(JSON.stringify(brickutilsPyenv)))).toEqual(brickutilsPyenv);
    expect(readRenv(JSON.stringify(samplesRenv))).toEqual(samplesRenv);
    expect(readSettings('{"format": 4}')).toEqual({ format: 4 });
  });

  it('refuse a newer format as a newer app\'s, not as a mistake', () => {
    const err = thrown(() => readPyenv('{"format": 5, "packages": "whatever format 5 means"}'));
    expect(err).toBeInstanceOf(NewerFormatError);
    expect(err).not.toBeInstanceOf(RepoLayoutError);
    expect(err).toMatchObject({ file: 'pyenv.json', format: 5, newest: 4 });
    expect(err.message).toBe('pyenv.json was made by a newer dagboard.ai: it has format 5, and this app reads up to 4');
    expect(thrown(() => readSettings('{"format": 5}'))).toBeInstanceOf(NewerFormatError);
    expect(thrown(() => readRenv('{"format": 5}'))).toBeInstanceOf(NewerFormatError);
  });

  it('refuse a file that isn\'t one of the format\'s, naming it and each problem', () => {
    expect(thrown(() => readSettings('{"format": 3}'))).toEqual(new RepoLayoutError('settings.json: /format: Must be 4'));
    expect(thrown(() => readSettings('{"format": 4.5}'))).toEqual(new RepoLayoutError('settings.json: /format: Must be 4'));
    expect(thrown(() => readSettings('[]'))).toEqual(new RepoLayoutError('settings.json must hold a JSON object'));
    expect(thrown(() => readRenv('{"format": 4,'))).toBeInstanceOf(RepoLayoutError);
    expect(thrown(() => readRenv(new Uint8Array([0x7b, 0xff, 0x7d])))).toBeInstanceOf(RepoLayoutError);
    expect(thrown(() => readSettings('{"format": 4, "name": "", "version": "1"}')).message)
      .toBe('settings.json: /name: Must be at least 1 character; /version: Must match the pattern ^(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)$');
  });

  it("refuse a package's name the file doesn't take, which the schema's propertyNames rules", () => {
    expect(thrown(() => readPyenv('{"format": 4, "packages": {"scikit_learn": "*"}}')))
      .toEqual(new RepoLayoutError('pyenv.json: /packages/scikit_learn: "scikit_learn" isn\'t a name this file takes'));
    expect(thrown(() => readPyenv('{"format": 4, "packages": {"Scipy": "*"}}'))).toBeInstanceOf(RepoLayoutError);
    expect(thrown(() => readRenv('{"format": 4, "packages": {"M_ASS": "*", "survival": ">=3.5-8"}}')).message)
      .toBe('renv.json: /packages/M_ASS: "M_ASS" isn\'t a name this file takes');
    expect(readRenv('{"format": 4, "packages": {"data.table": ">=1.15.0"}}').packages).toEqual({ 'data.table': '>=1.15.0' });
  });

  it("name the libraries, with their defaults", () => {
    expect(DEFAULT_PYTHON_LIBRARY).toBe(WORKSPACE_LIBRARY);
    expect(libraryNames()).toEqual({ python: 'workspace', r: 'workspace' });
    expect(libraryNames({ library: { python: 'brickutils' } })).toEqual({ python: 'brickutils', r: 'brickutils' });
    expect(libraryNames({ library: { python: 'examples', r: 'rexamples' } })).toEqual({ python: 'examples', r: 'rexamples' });
    // An R package's name can't hold _, so a workspace with R bricks names its R library itself
    expect(libraryNames({ library: { python: 'my_lib' } })).toEqual({ python: 'my_lib' });
    expect(libraryNames({ library: { r: 'rlab' } })).toEqual({ python: 'workspace', r: 'rlab' });
  });
});

describe("format 3's declarations in format 4's terms", () => {
  const brickutilsPyproject = `[project]
name = "microquant-brickutils"
version = "1.4.11"
requires-python = ">=3.11"
dependencies = ["numpy>=2.1.2", "pandas>=2.2.3", "requests>=2.32.3"]

[tool.bricks]
name = "brickutils"
browser-exclude = []
packages = ["requests"]
`;

  it("read pyproject.toml's [tool.bricks] and [project] as pyenv.json would hold them", () => {
    const { library, pyenv, floors } = pyprojectEnvironment(brickutilsPyproject);
    expect(library.name).toBe('brickutils');
    expect(pyenv).toEqual({ format: 4, python: '>=3.11', packages: { requests: '>=2.32.3' } });
    expect(floors).toEqual({ numpy: '>=2.1.2', pandas: '>=2.2.3', requests: '>=2.32.3' });
    expect(schemaProblems(pyenvSchema, pyenv)).toEqual([]);
    const lab = pyprojectEnvironment('[tool.bricks]\nname = "lab"\nrequires-environment = "py-2026.10"\nbrowser-exclude = ["feeds.live"]\npackages = ["scipy"]\n');
    expect(lab.pyenv).toEqual({ format: 4, release: 'py-2026.10', packages: { scipy: '*' }, browserExclude: ['feeds.live'] });
    expect(readPyenv(JSON.stringify(lab.pyenv))).toEqual(lab.pyenv);
  });

  it("name the library by [project] when [tool.bricks] doesn't, if that's an identifier", () => {
    expect(pyprojectEnvironment('[project]\nname = "research"\n\n[tool.bricks]\npackages = []\n').library.name).toBe('research');
    expect(() => pyprojectEnvironment('[project]\nname = "my-research"\n\n[tool.bricks]\n')).toThrow(new RepoLayoutError('pyproject.toml has no [tool.bricks] name'));
  });

  it("take each dependency's floor, and none from one with a marker or without a floor", () => {
    expect(dependencyFloors([
      'NumPy >= 2.1.2, <3', 'scikit_learn~=1.8.0', 'ta==0.11.0', 'pyarrow==22.*', 'requests[socks]>=2.32', 'yfinance>=0.2.65; sys_platform != "emscripten"',
      'cachetools', 'tzdata>=2025.2,>=2024.1',
    ])).toEqual({ numpy: '>=2.1.2', 'scikit-learn': '>=1.8.0', ta: '>=0.11.0', requests: '>=2.32', tzdata: '>=2024.1' });
    expect(normalizedPackageName('Python_Calamine')).toBe('python-calamine');
    expect(normalizedPackageName('zope.interface')).toBe('zope-interface');
  });

  it("make renv.json from what a DESCRIPTION's Depends and Imports require, leaving out R's base packages", () => {
    // rexamples' DESCRIPTION: Depends: R (>= 4.4); Imports: stats, survival, MASS, nlme
    const requirements = [{ name: 'R', version: { operator: '>=', version: '4.4' } }, { name: 'stats' }, { name: 'survival' }, { name: 'MASS' }, { name: 'nlme' }];
    // A DESCRIPTION names no environment release
    expect(renvOfRequirements(requirements)).toEqual({ format: 4, r: samplesRenv.r, packages: samplesRenv.packages });
    expect(renvOfRequirements([{ name: 'survival', version: { operator: '>=', version: '3.5-8' } }, { name: 'MASS', version: { operator: '==', version: '7.3' } }]))
      .toEqual({ format: 4, packages: { survival: '>=3.5-8', MASS: '*' } });
    expect(renvOfRequirements([{ name: 'R', version: { operator: '>', version: '4' } }, { name: 'utils' }])).toEqual({ format: 4 });
  });
});

describe('detecting a listing\'s format', () => {
  const lock = (format: unknown) => JSON.stringify({ format, edition: 'single-user', libraries: [], runtimes: [] });

  it('takes an empty folder, or one with only what any repo has, as an empty format-4 workspace', () => {
    expect(detectFormat([])).toEqual({ format: 4, by: 'empty' });
    expect(detectFormat(['README.md', 'LICENSE', 'NOTICE', '.gitignore', '.github/workflows/ci.yml', '.DS_Store', '__MACOSX/x', 'Thumbs.db'])).toEqual({ format: 4, by: 'empty' });
  });

  it("goes by the lock's format first", () => {
    expect(detectFormat(['.dagboard/lock.json', 'settings.json'], { lock: lock(3) })).toEqual({ format: 3, by: 'lock' });
    expect(detectFormat(['.dagboard/lock.json'], { lock: lock(2) })).toEqual({ format: 3, by: 'lock' });
    expect(detectFormat(['.dagboard/lock.json', 'pyproject.toml'], { lock: lock(4), pyproject: '[tool.bricks]\nname = "w"\n' })).toEqual({ format: 4, by: 'lock' });
    expect(detectFormat(['.dagboard/lock.json'], { lock: lock(5) })).toEqual({ format: 'newer', lockFormat: 5 });
    // A lock the detection can't read leaves it to the other files, and its reader to say what's wrong
    expect(detectFormat(['.dagboard/lock.json', 'pyproject.toml'], { lock: '{', pyproject: '[tool.bricks]\n' })).toEqual({ format: 3, by: 'bricks table' });
    expect(detectFormat(['.dagboard/lock.json'], { lock: lock('3') })).toEqual({ format: 4, by: 'workspace files' });
    expect(detectFormat(['.dagboard/lock.json'])).toEqual({ format: 4, by: 'workspace files' });
  });

  it("takes format 4's own files as format 4, even beside format 3's", () => {
    for (const path of ['settings.json', 'pyenv.json', 'renv.json', 'logicbricks/python/lab/x.py', 'logicbricks/r/lab/DESCRIPTION']) {
      expect(detectFormat([path, 'README.md']), path).toEqual({ format: 4, by: 'format 4 files' });
    }
    expect(detectFormat(['pyproject.toml', 'settings.json', 'workspace/x.py'], { pyproject: '[tool.bricks]\nname = "workspace"\n' }))
      .toEqual({ format: 4, by: 'format 4 files' });
  });

  it('takes a pyproject.toml with a [tool.bricks] table as format 3, and a plain Python project as none', () => {
    const files = ['pyproject.toml', 'research/x.py', 'dagboards/Prices.dgb'];
    expect(detectFormat(files, { pyproject: '[project]\nname = "r"\n\n[tool.bricks]\nname = "research"\n' })).toEqual({ format: 3, by: 'bricks table' });
    expect(detectFormat(['pyproject.toml', 'src/app.py'], { pyproject: '[project]\nname = "app"\n' })).toEqual({ format: 'none', by: 'other files' });
    // Without its text, the pyproject.toml is taken as a plain project's: the dagboards still make it a workspace
    expect(detectFormat(files)).toEqual({ format: 4, by: 'workspace files' });
  });

  it("takes dagboards or widgets alone as format 4, and an earlier bundle's or another project's files as none", () => {
    expect(detectFormat(['dagboards/Prices.dgb', 'answers/x.json'])).toEqual({ format: 4, by: 'workspace files' });
    expect(detectFormat(['widgets/candles/widget.json', 'widgets/candles/index.js'])).toEqual({ format: 4, by: 'workspace files' });
    expect(detectFormat(['dagboards/old/Prices.dgb'])).toEqual({ format: 'none', by: 'other files' });
    expect(detectFormat(['manifest.json', 'dagboards/x.json'])).toEqual({ format: 'none', by: 'bundle' });
    expect(detectFormat(['src/main.c', 'README.md'])).toEqual({ format: 'none', by: 'other files' });
    expect(detectFormat(['data/prices.csv'])).toEqual({ format: 'none', by: 'other files' });
  });
});

describe("a workspace's layout in format 4's terms", () => {
  const shared = ['dagboards/Prices.dgb', 'dagboards/Prices.results.json', 'data/prices.csv', 'widgets/candles/widget.json', '.dagboard/lock.json', '.dagboard/bricks/txt/upper.json'];
  const format3 = [
    ...shared, 'pyproject.toml', 'README.md', '.dagboard/settings/user.json', '.dagboard/settings/appearance.json',
    'lab/__init__.py', 'lab/txt/__init__.py', 'lab/txt/upper.py', 'lab/data/rates.csv', 'r/DESCRIPTION', 'r/R/fit.R', 'r/inst/bricks/ts/stl.R',
  ];
  const format4 = [
    ...shared, 'settings.json', 'pyenv.json', 'renv.json', 'README.md', 'pyproject.toml',
    'logicbricks/python/lab/__init__.py', 'logicbricks/python/lab/txt/__init__.py', 'logicbricks/python/lab/txt/upper.py', 'logicbricks/python/lab/data/rates.csv',
    'logicbricks/r/rlab/DESCRIPTION', 'logicbricks/r/rlab/R/fit.R', 'logicbricks/r/rlab/inst/bricks/ts/stl.R',
  ];

  it("finds the same libraries' files, settings and declarations in format 3 and format 4", () => {
    const three = workspaceLayout(format3, 3, { python: 'lab', r: 'rlab' });
    const four = workspaceLayout([...format4].reverse(), 4, { python: 'lab', r: 'rlab' });
    const paths = (files: { format4?: string }[]) => files.map((f) => f.format4);
    expect(paths(three.python.files)).toEqual(four.python.files.map((f) => f.path));
    expect(paths(three.python.files)).toEqual(paths(four.python.files));
    expect(paths(three.r[0]!.files)).toEqual(four.r[0]!.files.map((f) => f.path));
    expect(three.workspace).toEqual(four.workspace);
    expect(three.workspace).toEqual([...shared].sort());
    expect(three).toMatchObject({
      settings: ['.dagboard/settings/appearance.json', '.dagboard/settings/user.json'], pythonEnvironment: 'pyproject.toml', python: { name: 'lab', folder: 'lab/' },
      r: [{ name: 'rlab', folder: 'r/', description: 'r/DESCRIPTION' }], other: ['README.md'], reserved: [], otherLibraries: [],
    });
    expect(three.rEnvironment).toBeUndefined();
    expect(four).toMatchObject({
      settings: ['settings.json'], pythonEnvironment: 'pyenv.json', rEnvironment: 'renv.json', python: { name: 'lab', folder: 'logicbricks/python/lab/' },
      r: [{ name: 'rlab', folder: 'logicbricks/r/rlab/', description: 'logicbricks/r/rlab/DESCRIPTION' }], other: ['README.md', 'pyproject.toml'],
    });
    expect(pythonBrickPath('lab', 'txt.upper')).toBe('logicbricks/python/lab/txt/upper.py');
  });

  it("reads format 3's R libraries from r/ as one package, or from each r/<name>/", () => {
    const unnamed = workspaceLayout(['r/DESCRIPTION', 'r/R/fit.R'], 3, { python: 'workspace' });
    expect(unnamed.r).toEqual([{ folder: 'r/', description: 'r/DESCRIPTION', files: [{ path: 'r/DESCRIPTION' }, { path: 'r/R/fit.R' }] }]);
    const several = workspaceLayout(['r/a/DESCRIPTION', 'r/a/R/x.R', 'r/b/DESCRIPTION', 'r/notes.txt', 'r/c/R/y.R'], 3, { python: 'workspace' });
    expect(several.r.map(({ name, folder, files }) => ({ name, folder, files: files.map((f) => f.format4) }))).toEqual([
      { name: 'a', folder: 'r/a/', files: ['logicbricks/r/a/DESCRIPTION', 'logicbricks/r/a/R/x.R'] },
      { name: 'b', folder: 'r/b/', files: ['logicbricks/r/b/DESCRIPTION'] },
    ]);
    expect(several.other).toEqual(['r/c/R/y.R', 'r/notes.txt']);
  });

  it("keeps format 4's reserved folder and other libraries' folders apart, to keep and ignore", () => {
    const layout = workspaceLayout(
      ['databricks/sales.sql', 'logicbricks/python/old/x.py', 'logicbricks/python/conftest.py', 'logicbricks/r/other/DESCRIPTION', 'logicbricks/python/lab/x.py'],
      4, { python: 'lab' },
    );
    expect(layout).toMatchObject({
      reserved: ['databricks/sales.sql'], otherLibraries: ['logicbricks/python/old/', 'logicbricks/r/other/'], other: ['logicbricks/python/conftest.py'],
      python: { files: [{ path: 'logicbricks/python/lab/x.py', format4: 'logicbricks/python/lab/x.py' }] }, r: [],
    });
  });

  it("names the widgets' folder as the widget packages do", () => {
    expect(`${WIDGETS_FOLDER}/`).toBe(REPO_WIDGETS);
  });
});

describe("a workspace's library, settings and declarations, read in either format", () => {
  const pyproject = `[project]\nname = "microquant-brickutils"\nversion = "1.5.0"\nrequires-python = ">=3.11"\ndependencies = ["numpy>=2.1.2"]\n\n`
    + '[tool.bricks]\nname = "brickutils"\npackages = ["numpy"]\nrequires-environment = "py-2026.10"\nbrowser-exclude = ["feeds"]\n';
  const settings = JSON.stringify({ format: 4, name: 'brickutils', version: '1.5.0', library: { python: 'brickutils' } });
  const pyenv = JSON.stringify({ format: 4, release: 'py-2026.10', python: '>=3.11', packages: { numpy: '>=2.1.2' }, browserExclude: ['feeds'] });

  it('gives format 3 and its format-4 conversion the same library, in their own package folders', () => {
    const three = readLayout(['pyproject.toml', 'brickutils/__init__.py'], { pyproject });
    const four = readLayout(['settings.json', 'pyenv.json', 'logicbricks/python/brickutils/__init__.py'], { settings, pyenv });
    expect(three).toEqual({
      format: 3, by: 'bricks table', names: { python: 'brickutils' }, folder: 'brickutils/', declarations: ['pyproject.toml'],
      library: { name: 'brickutils', browserExclude: ['feeds'], packages: ['numpy'], requiresEnvironment: 'py-2026.10' },
      pyenv: { format: 4, release: 'py-2026.10', python: '>=3.11', packages: { numpy: '>=2.1.2' }, browserExclude: ['feeds'] },
    });
    expect(four).toEqual({
      ...three, format: 4, by: 'format 4 files', names: { python: 'brickutils', r: 'brickutils' }, folder: 'logicbricks/python/brickutils/',
      declarations: ['settings.json', 'pyenv.json'], settings: JSON.parse(settings),
    });
  });

  it('takes the defaults of format 4 where its files are missing, and reads renv.json where it has one', () => {
    expect(readLayout(['.dagboard/lock.json'], { lock: '{"format": 4}' })).toMatchObject({
      format: 4, by: 'lock', names: { python: DEFAULT_PYTHON_LIBRARY, r: DEFAULT_PYTHON_LIBRARY }, folder: 'logicbricks/python/workspace/',
      library: { name: 'workspace', browserExclude: [], packages: [] }, pyenv: { format: 4 }, declarations: [],
    });
    expect(readLayout(['renv.json'], { renv: '{"format": 4, "r": ">=4.4"}' })).toMatchObject({ renv: { format: 4, r: '>=4.4' }, declarations: ['renv.json'] });
    // A text the listing doesn't have isn't read
    expect(readLayout(['pyenv.json'], { pyenv: '{"format": 4}', settings })).toMatchObject({ names: { python: 'workspace' } });
  });

  it('refuses a newer lock or file as a newer app\'s, files that aren\'t a workspace\'s, and format 3 without its library', () => {
    expect(thrown(() => readLayout(['.dagboard/lock.json'], { lock: '{"format": 5}' }))).toBeInstanceOf(NewerFormatError);
    expect(thrown(() => readLayout(['settings.json'], { settings: '{"format": 5}' }))).toBeInstanceOf(NewerFormatError);
    expect(thrown(() => readLayout(['settings.json'], { settings: '{"format": 4, "library": {"python": "a-b"}}' }))).toBeInstanceOf(RepoLayoutError);
    expect(thrown(() => readLayout(['main.py'], {}))).toBeInstanceOf(RepoLayoutError);
    expect(thrown(() => readLayout(['manifest.json'], {}))).toBeInstanceOf(RepoLayoutError);
    expect(thrown(() => readLayout(['.dagboard/lock.json'], { lock: '{"format": 3}' })).message).toBe('the workspace has no pyproject.toml, which names its library in [tool.bricks]');
    expect(thrown(() => readLayout(['pyproject.toml'], { pyproject: '[tool.bricks]\n' }))).toBeInstanceOf(RepoLayoutError);
    expect(readLayout(['pyproject.toml'], { pyproject: pyprojectText('mine') })).toMatchObject({ format: 3, folder: 'mine/' });
  });
});

// The cases bridge-core's reader runs too (common/workers/py/tests/test_workspace.py), so the two
// read a workspace alike
describe("the cases the format's readers share with bridge-core", () => {
  interface FileCase { file: string; content?: unknown; text?: string; library?: Record<string, string>; error?: 'newer' | 'invalid' }
  const readers: Record<string, (content: string) => Record<string, unknown>> = {
    'settings.json': (content) => readSettings(content) as unknown as Record<string, unknown>,
    'pyenv.json': (content) => readPyenv(content) as unknown as Record<string, unknown>,
    'renv.json': (content) => readRenv(content) as unknown as Record<string, unknown>,
  };

  it.each((shared.files as FileCase[]).map((c) => [`${c.file} ${c.text ?? JSON.stringify(c.content)}`, c] as const))('%s', (_, c) => {
    const text = c.text ?? JSON.stringify(c.content);
    if (c.error !== undefined) {
      const err = thrown(() => readers[c.file]!(text));
      expect(err).toBeInstanceOf(c.error === 'newer' ? NewerFormatError : RepoLayoutError);
      return;
    }
    const read = readers[c.file]!(text);
    expect(read).toEqual(JSON.parse(text));
    if (c.library !== undefined) expect(libraryNames(read)).toEqual(c.library);
  });

  it.each(shared.listings.map((c) => [JSON.stringify(c.paths), c] as const))('%s', (_, c) => {
    const texts = { ...('lock' in c && { lock: c.lock }), ...('pyproject' in c && { pyproject: c.pyproject }) };
    expect(detectFormat(c.paths, texts)).toEqual(c.format);
  });
});

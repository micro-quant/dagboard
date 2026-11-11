// The app's third-party licences: vite/licenses.ts writes licenses.txt with the npm
// packages whose code a bundle holds, a worker's included, each with its licence files, the icon
// sets, and, with the Pyodide assets, Pyodide, CPython and the packages of their lock that this
// repo doesn't build, with the licences in their wheels, and the public datasets in this repo's
// wheels, each distinct licence text once, after every package that ships it. It fails the build on
// a licence that vite/allowed-licenses.ts doesn't allow, and on a data file that DATA doesn't list.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { build, resolveConfig } from 'vite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { IconSet } from '../vite/icon-subset.ts';
import { SYNTHETIC } from '@microquant/samples';
import { MANIFEST, packageLicenseFile, R_PACKAGE_FILES } from '@microquant/webr-host/plan';
import { dataFiles, licenses, licensesFile, packageFolder, readLicenses, sourceUrl, wheelLicense } from '../vite/licenses.ts';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'licenses-'));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function write(path: string, contents: string | Uint8Array) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), contents);
}

/**
 * A package in the fixture app's node_modules. Their modules export objects, since Rolldown inlines
 * a string constant where it's used, and then bundles no code of its module.
 */
function npmPackage(name: string, json: object, files: Record<string, string>) {
  write(`app/node_modules/${name}/package.json`, JSON.stringify({ name, ...json }));
  for (const [file, contents] of Object.entries(files)) write(`app/node_modules/${name}/${file}`, contents);
}

const ICON_SET = {
  prefix: 'tabler',
  info: {
    name: 'Tabler Icons',
    version: '3.49.0',
    author: { name: 'Paweł Kuna', url: 'https://github.com/tabler/tabler-icons' },
    license: { title: 'MIT', spdx: 'MIT', url: 'https://github.com/tabler/tabler-icons/blob/master/LICENSE' },
  },
  icons: {},
} as IconSet;

/** A wheel with these files in its .dist-info. */
const wheel = (name: string, files: Record<string, string>) =>
  zipSync({
    [`${name}/__init__.py`]: strToU8(''),
    ...Object.fromEntries(Object.entries(files).map(([file, contents]) => [`${name}-1.0.dist-info/${file}`, strToU8(contents)])),
  });

describe('licenses.txt', () => {
  it("lists the packages whose code the app's bundle and a worker's hold, with their licence files", async () => {
    write('app/index.html', '<!doctype html><script type="module" src="./main.js"></script>');
    write(
      'app/main.js',
      [
        "import { a } from 'pkg-a';",
        "import { dropped } from 'pkg-dropped';",
        "import '@scope/pkg-b/style.css';",
        'console.log(a);',
        "new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });",
      ].join('\n'),
    );
    write('app/worker.js', "import { w } from 'pkg-w';\nself.postMessage(w);");
    npmPackage('pkg-a', { version: '1.0.0', license: 'MIT', main: 'index.js', repository: 'git+https://github.com/o/pkg-a.git' }, {
      'index.js': "export const a = { name: 'a' };",
      LICENSE: 'MIT License\r\n\r\nCopyright (c) A\r\n',
    });
    npmPackage('@scope/pkg-b', { version: '2.0.0', license: { type: 'ISC' }, repository: 'o/pkg-b' }, {
      'style.css': '.b { color: red; }',
      'LICENSE.md': 'ISC License, B',
      NOTICE: 'B notice',
    });
    npmPackage('pkg-w', { version: '3.0.0', licenses: [{ type: 'Apache-2.0' }], main: 'index.js', homepage: 'https://w.example' }, {
      'index.js': "export const w = { name: 'w' };",
    });
    npmPackage('pkg-dropped', { version: '4.0.0', license: 'MIT', main: 'index.js', sideEffects: false }, {
      'index.js': "export const dropped = 'dropped';",
      LICENSE: 'Dropped',
    });
    const plugins = licenses({ assets: join(root, 'assets'), iconSets: () => [ICON_SET], root, libraries: [] });

    await build({
      root: join(root, 'app'),
      configFile: false,
      logLevel: 'silent',
      build: { outDir: join(root, 'dist') },
      plugins: [plugins.app],
      worker: { format: 'es', plugins: () => [plugins.worker()] },
    });

    const file = readFileSync(join(root, 'dist', 'licenses.txt'), 'utf8');
    const rule = '-'.repeat(80);
    expect(file).toContain(`${rule}\n@scope/pkg-b 2.0.0\nLicense: ISC\nSource: https://github.com/o/pkg-b\n${rule}\nLICENSE.md:\n\nISC License, B\n\nNOTICE:\n\nB notice`);
    expect(file).toContain(`${rule}\npkg-a 1.0.0\nLicense: MIT\nSource: https://github.com/o/pkg-a\n${rule}\nMIT License\n\nCopyright (c) A\n`);
    expect(file).toContain(`${rule}\npkg-w 3.0.0\nLicense: Apache-2.0\nSource: https://w.example\n${rule}\nThe package has no licence file.`);
    expect(file.indexOf('@scope/pkg-b')).toBeLessThan(file.indexOf('pkg-a 1.0.0'));
    expect(file).not.toContain('pkg-dropped');
    expect(file).toContain(
      'Tabler Icons 3.49.0 (tabler), by Paweł Kuna (https://github.com/tabler/tabler-icons)\nLicense: MIT (https://github.com/tabler/tabler-icons/blob/master/LICENSE)',
    );
    // A build without the Pyodide assets ships no Python
    expect(file).not.toContain('Pyodide');
  });

  it('prints a licence text that packages share once, after each of their headers, and keeps a different copyright line apart', () => {
    const mit = (holder: string) => `MIT License\n\nCopyright (c) 2024 ${holder}\n`;
    npmPackage('@ui/core', { version: '1.0.0', license: 'MIT', repository: 'o/ui' }, { LICENSE: mit('UI') });
    npmPackage('@ui/hooks', { version: '1.0.0', license: 'MIT', repository: 'o/ui' }, { LICENSE: mit('UI') });
    npmPackage('other', { version: '2.0.0', license: 'MIT' }, { LICENSE: mit('Other') });
    npmPackage('bare-a', { version: '3.0.0', license: 'MIT' }, {});
    npmPackage('bare-b', { version: '3.0.0', license: 'MIT' }, {});
    const folders = ['@ui/hooks', 'other', '@ui/core', 'bare-a', 'bare-b'].map((name) => join(root, 'app', 'node_modules', name));

    const file = licensesFile(folders, { assets: join(root, 'assets'), iconSets: () => [], root, libraries: [] });

    const rule = '-'.repeat(80);
    expect(file).toContain(
      [rule, '@ui/core 1.0.0', 'License: MIT', 'Source: https://github.com/o/ui', rule, '@ui/hooks 1.0.0', 'License: MIT', 'Source: https://github.com/o/ui', rule, mit('UI')].join('\n'),
    );
    expect(file.split('Copyright (c) 2024 UI')).toHaveLength(2);
    expect(file).toContain([rule, 'other 2.0.0', 'License: MIT', rule, mit('Other')].join('\n'));
    // Each package without a licence file keeps its own section
    expect(file).toContain([rule, 'bare-a 3.0.0', 'License: MIT', rule, 'The package has no licence file.'].join('\n'));
    expect(file).toContain([rule, 'bare-b 3.0.0', 'License: MIT', rule, 'The package has no licence file.'].join('\n'));
  });

  it('lists a package whose file the build copies, as a font that a stylesheet names', async () => {
    write('app/index.html', '<!doctype html><script type="module" src="./main.js"></script>');
    write('app/main.js', "import './fonts.css';");
    write('app/fonts.css', "@font-face { font-family: 'F'; src: url('pkg-font/files/f.woff2') format('woff2'); }");
    npmPackage('pkg-font', { version: '5.0.0', license: 'MIT' }, {
      // Larger than Vite inlines, so the build copies it
      'files/f.woff2': 'wOF2'.padEnd(8192, '.'),
      LICENSE: 'Font licence',
    });
    const plugins = licenses({ assets: join(root, 'assets'), iconSets: () => [], root, libraries: [] });

    await build({ root: join(root, 'app'), configFile: false, logLevel: 'silent', build: { outDir: join(root, 'dist') }, plugins: [plugins.app] });

    const rule = '-'.repeat(80);
    expect(readFileSync(join(root, 'dist', 'licenses.txt'), 'utf8')).toContain(`${rule}\npkg-font 5.0.0\nLicense: MIT\n${rule}\nFont licence`);
  });

  it("lists Pyodide, CPython and the assets' packages that this repo doesn't build, with their wheels' licences", () => {
    write('common/workers/py/pyproject.toml', '[project]\nname = "bridge_core"\nversion = "0.1.0"\n');
    write(
      'assets/pyodide-lock.json',
      JSON.stringify({
        info: { python: '3.14.2' },
        packages: {
          'bridge-core': { name: 'bridge-core', version: '0.1.0', file_name: 'bridge_core-0.1.0-py3-none-any.whl' },
          six: { name: 'six', version: '1.17.0', file_name: 'six-1.17.0-py2.py3-none-any.whl' },
          pytz: { name: 'pytz', version: '2025.2', file_name: 'pytz-2025.2-py2.py3-none-any.whl' },
        },
      }),
    );
    write('assets/bridge_core-0.1.0-py3-none-any.whl', wheel('bridge_core', { METADATA: 'Name: bridge-core\nLicense-Expression: MIT\n' }));
    write('assets/six-1.17.0-py2.py3-none-any.whl', wheel('six', { METADATA: 'Name: six\nLicense-Expression: MIT\n\nThe body.', 'licenses/LICENSE': 'Six licence' }));
    write(
      'assets/pytz-2025.2-py2.py3-none-any.whl',
      wheel('pytz', { METADATA: 'Name: pytz\nLicense: The MIT License\n        Copyright (c) pytz\nClassifier: License :: OSI Approved :: MIT License\n' }),
    );

    const file = licensesFile([], { assets: join(root, 'assets'), iconSets: () => [], root, libraries: [] });

    const python = file.slice(file.indexOf('Python\n'));
    expect(python).toContain('Pyodide 314.0.7, with CPython 3.14.2 and its standard library');
    expect(python).toContain('Pyodide: MPL-2.0, https://github.com/pyodide/pyodide/blob/314.0.7/LICENSE');
    expect(python).toContain('CPython: the PSF License Agreement (PSF-2.0), https://docs.python.org/3.14/license.html');
    expect(python).toContain('six 1.17.0\nLicense: MIT\n');
    expect(python).toContain('Six licence');
    // A License field with the licence's text, and the licence's name in a classifier
    expect(python).toContain('pytz 2025.2\nLicense: MIT License\n');
    expect(python).toContain('The MIT License\nCopyright (c) pytz');
    expect(python).not.toContain('bridge-core');
  });

  it('prints a licence text that wheels share once', () => {
    const files = (name: string) => ({
      [`${name}-1.0.dist-info/METADATA`]: `Name: ${name}\nLicense-Expression: BSD-3-Clause\n`,
      [`${name}-1.0.dist-info/licenses/LICENSE`]: 'Copyright (c) Team\n',
    });
    assets('3.14.2', {
      a: { version: '1.0', file_name: 'a-1.0-py3-none-any.whl', files: files('a') },
      b: { version: '1.0', file_name: 'b-1.0-py3-none-any.whl', files: files('b') },
    });

    const file = licensesFile([], { assets: join(root, 'assets'), iconSets: () => [], root, libraries: [] });

    const rule = '-'.repeat(80);
    expect(file).toContain(
      [rule, 'a 1.0', 'License: BSD-3-Clause', 'Source: https://pypi.org/project/a/1.0/', rule, 'b 1.0', 'License: BSD-3-Clause', 'Source: https://pypi.org/project/b/1.0/', rule, 'Copyright (c) Team'].join('\n'),
    );
    expect(file.split('Copyright (c) Team')).toHaveLength(2);
  });

  it("prints the licence text that R and R's packages share once, after each of their headers", () => {
    write(`webr/${MANIFEST}`, JSON.stringify({ webr: '0.6.0', r: '4.6.0', packages: [], files: {} }));
    write('webr/LICENSE.md', "webR's licence");
    write('webr/R-COPYING', 'GNU GENERAL PUBLIC LICENSE');
    for (const pkg of R_PACKAGE_FILES) write(`webr/${packageLicenseFile(pkg)}`, 'GNU GENERAL PUBLIC LICENSE\n');

    const file = licensesFile([], { assets: join(root, 'assets'), webr: join(root, 'webr'), iconSets: () => [], root, libraries: [] });

    const r = file.slice(file.indexOf('\nR\n'));
    expect(r.split('GNU GENERAL PUBLIC LICENSE')).toHaveLength(2);
    expect(r.split("webR's licence")).toHaveLength(2);
    const rule = '-'.repeat(80);
    const last = R_PACKAGE_FILES.at(-1)!;
    expect(r).toContain(`${rule}\n${last.name} ${last.version}, an R package a brick loads with library(${last.name})`);
    expect(r).toContain(`Source: ${last.source}\n${rule}\nGNU GENERAL PUBLIC LICENSE`);
    expect(r.indexOf('R 4.6.0, with its base packages')).toBeLessThan(r.indexOf(`${last.name} ${last.version}`));
  });

  it("is in the app's build", async () => {
    const config = await resolveConfig({ configFile: new URL('../vite.config.ts', import.meta.url).pathname, logLevel: 'silent' }, 'build');
    expect(config.plugins.map(({ name }) => name)).toContain('licenses');
  });
});

/** The fixture's Pyodide assets: the lock, and each package's wheel, from its files. */
function assets(python: string, wheels: Record<string, { version: string; file_name: string; files: Record<string, string> }>) {
  const packages = Object.fromEntries(Object.entries(wheels).map(([name, { version, file_name }]) => [name, { name, version, file_name }]));
  write('assets/pyodide-lock.json', JSON.stringify({ info: { python }, packages }));
  for (const { file_name, files } of Object.values(wheels)) {
    write(`assets/${file_name}`, zipSync(Object.fromEntries(Object.entries(files).map(([file, contents]) => [file, strToU8(contents)]))));
  }
}

describe('the licence check', () => {
  const app = () => ({ assets: join(root, 'assets'), iconSets: () => [], root, libraries: [] });

  it("fails the build on an npm package whose licence it doesn't allow, or can't read, a commercial one among them", async () => {
    write('app/index.html', '<!doctype html><script type="module" src="./main.js"></script>');
    write('app/main.js', "import { a } from 'pkg-a';\nimport { g } from 'pkg-gpl';\nimport { s } from 'pkg-see';\nimport { c } from 'pkg-commercial';\nconsole.log(a, g, s, c);");
    npmPackage('pkg-a', { version: '1.0.0', license: '(MIT OR GPL-3.0-only)', main: 'index.js' }, { 'index.js': "export const a = { name: 'a' };" });
    npmPackage('pkg-gpl', { version: '1.0.0', license: 'GPL-3.0-only', main: 'index.js' }, { 'index.js': "export const g = { name: 'g' };" });
    npmPackage('pkg-see', { version: '2.0.0', license: 'SEE LICENSE IN LICENSE', main: 'index.js' }, { 'index.js': "export const s = { name: 's' };" });
    npmPackage('pkg-commercial', { version: '12.1.2', license: 'SEE LICENSE IN https://example.com/licence', main: 'index.js' }, { 'index.js': "export const c = { name: 'c' };" });
    const plugins = licenses(app());

    await expect(
      build({ root: join(root, 'app'), configFile: false, logLevel: 'silent', build: { outDir: join(root, 'dist') }, plugins: [plugins.app] }),
    ).rejects.toThrow(
      [
        "The app ships what vite/allowed-licenses.ts doesn't allow:",
        'npm pkg-commercial 12.1.2: "SEE LICENSE IN https://example.com/licence", which isn\'t SPDX, and no entry names its version',
        "npm pkg-gpl 1.0.0: GPL-3.0-only, which isn't allowed",
        'npm pkg-see 2.0.0: "SEE LICENSE IN LICENSE", which isn\'t SPDX, and no entry names its version',
      ].join('\n'),
    );
  });

  it('refuses a wheel whose licence it doesn\'t allow, or reads only by hand for another version, and passes one it reads by hand', () => {
    const bsd = 'Name: x\nClassifier: License :: OSI Approved :: BSD License\n';
    assets('3.14.2', {
      pandas: { version: '3.0.2', file_name: 'pandas-3.0.2-cp314-cp314-pyemscripten_2026_0_wasm32.whl', files: { 'pandas-3.0.2.dist-info/METADATA': bsd } },
      scipy: { version: '9.9.9', file_name: 'scipy-9.9.9-py3-none-any.whl', files: { 'scipy-9.9.9.dist-info/METADATA': bsd } },
      gpl: { version: '1.0', file_name: 'gpl-1.0-py3-none-any.whl', files: { 'gpl-1.0.dist-info/METADATA': 'Name: gpl\nLicense-Expression: GPL-3.0-only\n' } },
      six: { version: '1.17.0', file_name: 'six-1.17.0-py2.py3-none-any.whl', files: { 'six-1.17.0.dist-info/METADATA': 'Name: six\nLicense-Expression: MIT\n' } },
    });

    const { file, refused } = readLicenses([], app());

    expect(refused).toEqual([
      "Python gpl 1.0: GPL-3.0-only, which isn't allowed",
      'Python scipy 9.9.9: "BSD License", which isn\'t SPDX, and no entry names its version',
    ]);
    // licenses.txt gives the licence read by hand, with what the wheel says, and where the package is
    expect(file).toContain('pandas 3.0.2\nLicense: BSD-3-Clause (its metadata says "BSD License")\nSource: https://pypi.org/project/pandas/3.0.2/\n');
    expect(file).not.toContain('\nData\n');
  });

  it("credits the public datasets in this repo's wheels, and refuses a data file that DATA doesn't list", () => {
    const data = (file: string) => [`examples/data/${file}`, 'a,b\n1,2\n'];
    assets('3.14.2', {
      'microquant-examples': {
        version: '0.1.0',
        file_name: 'microquant_examples-0.1.0-py3-none-any.whl',
        files: Object.fromEntries([
          ['examples/__init__.py', ''],
          ['microquant_examples-0.1.0.dist-info/METADATA', 'Name: microquant-examples\n'],
          data('ecb_euro_rates_monthly.csv'),
          data('positions.csv'),
          data('new.csv'),
        ]),
      },
    });

    const { file, refused } = readLicenses([], { ...app(), libraries: ['microquant-examples'] });

    expect(refused).toEqual(["microquant_examples-0.1.0-py3-none-any.whl!examples/data/new.csv: a data file that DATA doesn't list (vite/licenses.ts)"]);
    const rule = '-'.repeat(80);
    const section = file.slice(file.indexOf('\nData\n'));
    expect(section).toContain(
      [
        rule,
        'examples/data/ecb_euro_rates_monthly.csv',
        rule,
        "The European Central Bank's euro foreign exchange reference rates for ten currencies, on the last day of each month that has a rate, from 1999-01-29 to 2026-09-30.",
        "Source: The ECB's reference rates, as published, through the Frankfurter API (https://api.frankfurter.dev/v1), retrieved on 2026-10-19.",
        'License: The ECB allows its statistics to be reused with the source acknowledged.',
        'Cite as: Source: European Central Bank.',
      ].join('\n'),
    );
    // The made-up positions aren't credited, and a dataset the wheels lack isn't listed
    expect(section).not.toContain('positions.csv');
    expect(section).not.toContain('co2_mauna_loa_monthly.csv');
    // The repo's own packages aren't in the Python section
    expect(file.slice(file.indexOf('\nPython\n'), file.indexOf('\nData\n'))).not.toContain('microquant-examples');
  });

  it("credits the samples' data that isn't made up, from their credits and licences", () => {
    const sample = (id: string, licence: string) => ({ id, file: id, line: '', tags: [], credit: `Data: ${id}'s source.`, licence, category: 'Science and weather' as const });
    const rule = '-'.repeat(80);

    const { file } = readLicenses([], { ...app(), samples: [sample('Made up', SYNTHETIC), sample('Global temperature', 'In the public domain.')] });

    const section = file.slice(file.indexOf('\nSamples\n'));
    expect(section).toContain([rule, 'Global temperature', rule, "Data: Global temperature's source.", 'License: In the public domain.'].join('\n'));
    expect(section).not.toContain('Made up');
    expect(readLicenses([], { ...app(), samples: [sample('Made up', SYNTHETIC)] }).file).not.toContain('\nSamples\n');
    // The samples the build packs, by default
    expect(readLicenses([], app()).file).toContain(`${rule}\nGlobal temperature\n${rule}\n`);
  });

  it("takes a wheel's data files: neither code, nor its metadata, nor a folder", () => {
    const wheel = zipSync({
      'pkg/': new Uint8Array(),
      'pkg/__init__.py': strToU8(''),
      'pkg/__pycache__/__init__.cpython-313.pyc': strToU8(''),
      'pkg/stubs.pyi': strToU8(''),
      'pkg/py.typed': strToU8(''),
      'pkg/data/b.csv': strToU8('b'),
      'pkg/data/a.json': strToU8('a'),
      'pkg-1.0.dist-info/METADATA': strToU8('Name: pkg\n'),
      'pkg-1.0.dist-info/licenses/LICENSE': strToU8('MIT'),
    });
    expect(dataFiles(wheel)).toEqual(['pkg/data/a.json', 'pkg/data/b.csv']);
  });
});

describe('the licences plugin', () => {
  it("takes a module's package from the last node_modules in its path, and none for the app's own code", () => {
    expect(packageFolder('/r/node_modules/@a/b/dist/c.js?commonjs-proxy')).toBe('/r/node_modules/@a/b');
    expect(packageFolder('\0/r/node_modules/x/node_modules/y/index.js')).toBe('/r/node_modules/x/node_modules/y');
    expect(packageFolder('/r/common/client/ui-core/src/a.ts')).toBeUndefined();
  });

  it("reads a package's source from its repository, or else its homepage", () => {
    expect(sourceUrl({ repository: { type: 'git', url: 'git+ssh://git@github.com/o/r.git' } })).toBe('https://github.com/o/r');
    expect(sourceUrl({ repository: 'git@github.com:o/r.git' })).toBe('https://github.com/o/r');
    expect(sourceUrl({ repository: 'github:o/r' })).toBe('https://github.com/o/r');
    expect(sourceUrl({ homepage: 'https://h.example' })).toBe('https://h.example');
    expect(sourceUrl({})).toBeUndefined();
  });

  it("reads a wheel's licence from License-Expression, a short License field, or its classifiers", () => {
    expect(wheelLicense(wheel('a', { METADATA: 'Name: a\nLicense-Expression: BSD-3-Clause\nLicense: BSD\n' })).license).toBe('BSD-3-Clause');
    expect(wheelLicense(wheel('a', { METADATA: 'Name: a\nLicense: BSD\n' })).license).toBe('BSD');
    expect(wheelLicense(wheel('a', { METADATA: 'Name: a\nClassifier: License :: OSI Approved :: Apache Software License\n' })).license).toBe(
      'Apache Software License',
    );
    expect(wheelLicense(wheel('a', { METADATA: 'Name: a\n', LICENSE: 'A licence', 'COPYING.txt': 'A copying' })).texts).toEqual(['A copying', 'A licence']);
  });
});

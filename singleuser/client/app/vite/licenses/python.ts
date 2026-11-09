// The Python part, with the Pyodide host's assets in the build: Pyodide's runtime with its CPython,
// each package of the assets' lock that this repo doesn't build, with the licence from its wheel,
// and the data files of the wheels it does build.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { entryFor, READ_BY_HAND, refusal } from '../allowed-licenses.ts';
import { DATA, dataSection } from './data.ts';
import { grouped, LICENSE_FILE, RULE, text, type Section } from './text.ts';

/**
 * The names of the Python packages this repo builds: bridge-core, the host's module and the brick
 * libraries, in userlibs/py/<name> or userlibs/<name>/py.
 */
function ownPythonPackages(root: string): Set<string> {
  const userlibs = join(root, 'userlibs');
  const folders = [
    join(root, 'common', 'workers', 'py'),
    join(root, 'singleuser', 'workers', 'pyodide-host', 'py'),
    ...(existsSync(join(userlibs, 'py')) ? readdirSync(join(userlibs, 'py')).map((name) => join(userlibs, 'py', name)) : []),
    ...(existsSync(userlibs) ? readdirSync(userlibs).map((name) => join(userlibs, name, 'py')) : []),
  ];
  return new Set(
    folders
      .filter((folder) => existsSync(join(folder, 'pyproject.toml')))
      .map((folder) => /^name\s*=\s*"([^"]+)"/m.exec(readFileSync(join(folder, 'pyproject.toml'), 'utf8'))?.[1])
      .filter((name): name is string => name !== undefined)
      .map(normalizePython),
  );
}

/** A Python package's name as the lock has it (PEP 503). */
const normalizePython = (name: string): string => name.toLowerCase().replace(/[-_.]+/g, '-');

/** A wheel's licence, from its METADATA, and the texts of its licence files. */
export function wheelLicense(wheel: Uint8Array): { license?: string; texts: string[] } {
  const isLicenseFile = (name: string) => {
    const [, inside] = /^[^/]+\.dist-info\/(.+)$/.exec(name) ?? [];
    return inside !== undefined && (inside.startsWith('licenses/') || LICENSE_FILE.test(inside));
  };
  const files = unzipSync(wheel, { filter: ({ name }) => /^[^/]+\.dist-info\/METADATA$/.test(name) || isLicenseFile(name) });
  const metadata = Object.entries(files).find(([name]) => name.endsWith('/METADATA'))?.[1];
  const headers = metadata === undefined ? '' : strFromU8(metadata).split(/\r?\n\r?\n/)[0]!;
  // A header's value, with its continuation lines
  const values = (key: string) =>
    [...headers.matchAll(new RegExp(`^${key}: ?(.*(?:\\r?\\n[ \\t].*)*)`, 'gm'))].map(([, value]) => value!.replace(/\r?\n[ \t]+/g, '\n').trim());
  const [expression] = values('License-Expression');
  const [license] = values('License');
  const classifiers = values('Classifier')
    .filter((value) => value.startsWith('License :: '))
    .map((value) => value.split(' :: ').at(-1)!);
  const short = license !== undefined && license !== '' && !license.includes('\n') && license.length <= 80 ? license : undefined;
  const texts = Object.entries(files)
    .filter(([name]) => isLicenseFile(name))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, contents]) => text(strFromU8(contents)));
  // A License field that holds the licence's text, when the wheel has no file for it
  if (texts.length === 0 && license !== undefined && short === undefined && license !== '') texts.push(text(license));
  return { license: expression ?? short ?? (classifiers.length > 0 ? classifiers.join(' OR ') : undefined), texts };
}

/** A wheel's files that hold neither code nor its metadata. */
export function dataFiles(wheel: Uint8Array): string[] {
  const files: string[] = [];
  unzipSync(wheel, {
    filter: ({ name }) => {
      if (!name.endsWith('/') && !/^[^/]+\.dist-info\//.test(name) && !/(\.pyc?|\.pyi|(^|\/)py\.typed)$/.test(name)) files.push(name);
      return false;
    },
  });
  return files.sort();
}

interface Lock {
  info: { python: string };
  packages: Record<string, { name: string; version: string; file_name: string }>;
}

/**
 * The Python and Data sections, for the Pyodide assets in `assets`, with what the check refuses,
 * or undefined when there are none.
 */
export function pythonSections(assets: string, root: string): { python: string; data?: string; refused: string[] } | undefined {
  const lockFile = join(assets, 'pyodide-lock.json');
  if (!existsSync(lockFile)) return undefined;
  const lock = JSON.parse(readFileSync(lockFile, 'utf8')) as Lock;
  const pyodide = (JSON.parse(readFileSync(createRequire(import.meta.url).resolve('pyodide/package.json'), 'utf8')) as { version: string }).version;
  const python = lock.info.python;
  const own = ownPythonPackages(root);
  const runtime = [
    RULE,
    `Pyodide ${pyodide}, with CPython ${python} and its standard library`,
    RULE,
    `Pyodide: MPL-2.0, https://github.com/pyodide/pyodide/blob/${pyodide}/LICENSE`,
    `CPython: the PSF License Agreement (PSF-2.0), https://docs.python.org/${python.split('.').slice(0, 2).join('.')}/license.html`,
  ].join('\n');
  const refused: string[] = [];
  const packages = Object.values(lock.packages)
    .filter(({ name }) => !own.has(normalizePython(name)))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ name, version, file_name }): Section => {
      const { license, texts } = file_name.endsWith('.whl') ? wheelLicense(readFileSync(join(assets, file_name))) : { texts: [] };
      const byHand = entryFor(READ_BY_HAND, name, version);
      const why = refusal(license, byHand);
      if (why !== undefined) refused.push(`Python ${name} ${version}: ${why}`);
      // The licence read by hand, as SPDX, where the metadata's isn't
      const shown = byHand === undefined ? (license ?? 'none declared') : `${byHand.license} (its metadata says ${license === undefined ? 'none' : `"${license}"`})`;
      return {
        header: [`${name} ${version}`, `License: ${shown}`, `Source: https://pypi.org/project/${name}/${version}/`],
        text: texts.join('\n\n') || 'The package has no licence file.',
        shared: texts.length > 0,
      };
    });
  // This repo's wheels, whose data files DATA must list
  const listed = new Set(DATA.map(({ file }) => file));
  const data = new Set<string>();
  const ownWheels = Object.values(lock.packages)
    .filter(({ name, file_name }) => own.has(normalizePython(name)) && file_name.endsWith('.whl'))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const { file_name } of ownWheels) {
    for (const file of dataFiles(readFileSync(join(assets, file_name)))) {
      data.add(file);
      if (!listed.has(file)) refused.push(`${file_name}!${file}: a data file that DATA doesn't list (vite/licenses.ts)`);
    }
  }
  return { python: [runtime, ...(packages.length > 0 ? [grouped(packages)] : [])].join('\n\n'), data: dataSection(data), refused };
}

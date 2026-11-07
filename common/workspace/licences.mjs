// The licence check: every npm package that the repo's workspaces and its root's devDependencies
// install and every Python package that its requirements pin must be under an open-source licence,
// or a public-domain or open-data one, so that nothing commercial, source-available or
// non-commercial ships, nor anything with no licence. From the repo root, as `npm run check:licences`:
//   node common/workspace/licences.mjs
// It reads the root's package-lock.json and the requirements files, and needs neither npm ci nor
// the network. The app's release build checks what its bundles, its icon sets, its Pyodide wheels
// and its webR packages hold (singleuser/client/app/vite/allowed-licenses.ts).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

/** The repo's root. */
export const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/**
 * @typedef {object} Scope the part of a repo that the check reads, all of it when its lists are missing
 * @property {string[]} [include] the folders whose workspaces and requirements files it reads
 * @property {string[]} [exclude] folders under those whose requirements files it leaves out
 */

/**
 * The licences a repo may ship, as SPDX ids: OSI-approved open-source licences, the public-domain
 * dedications, and CC BY 4.0, for data and icons, such as caniuse-lite's data and Font Awesome's
 * free icons. OFL-1.1 is the fonts' licence.
 */
export const LICENCES = [
  '0BSD',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC-BY-4.0',
  'CC0-1.0',
  'ISC',
  'MIT',
  'MIT-0',
  'MPL-2.0',
  'OFL-1.1',
  'PSF-2.0',
  'Python-2.0',
  'Unlicense',
  'Zlib',
];

/**
 * @typedef {{ name: string, version: string, licence: string, why: string }} Exception a package
 *   that passes by its name and version, whatever it declares, with the licence read by hand and why
 * @typedef {{ name: string, version: string, licence: string | undefined, from: string }} Found a
 *   package, with its licence as it declares it, and where it's from: its lockfile path, or the
 *   requirements file that pins it
 */

/** The npm packages whose licence the lockfile doesn't give as SPDX, read by hand. */
export const NPM_EXCEPTIONS = /** @type {Exception[]} */ ([
  {
    name: 'rgbcolor',
    version: '1.0.1',
    licence: 'MIT',
    why: "canvg's colour parser: 'MIT OR SEE LICENSE IN FEEL-FREE.md', so its MIT side allows it",
  },
  {
    name: 'stack-trace',
    version: '0.0.9',
    licence: 'MIT',
    why: 'Its package.json declares no licence, and its License file is the MIT text',
  },
  {
    name: 'xtend',
    version: '2.2.0',
    licence: 'MIT',
    why: "Its package.json names MIT in the old 'licenses' list, which the lockfile leaves out, and its LICENSE is the MIT text",
  },
]);

/**
 * The Python packages that the repo's requirements pin, by their normalized name, with their
 * licence as SPDX, read from PyPI's metadata and their licence files. A new package needs an entry.
 */
export const PYTHON = /** @type {Record<string, string>} */ ({
  'asn1crypto': 'MIT',
  'beautifulsoup4': 'MIT',
  'cachetools': 'MIT',
  'certifi': 'MPL-2.0',
  'cffi': 'MIT',
  'charset-normalizer': 'MIT',
  'cryptography': 'Apache-2.0 OR BSD-3-Clause',
  'curl-cffi': 'MIT',
  'duckdb': 'MIT',
  'formulaic': 'MIT',
  'grpcio': 'Apache-2.0',
  'grpcio-tools': 'Apache-2.0',
  'idna': 'BSD-3-Clause',
  'interface-meta': 'MIT',
  'joblib': 'BSD-3-Clause',
  'lxml': 'BSD-3-Clause',
  'multitasking': 'Apache-2.0',
  'narwhals': 'MIT',
  'networkx': 'BSD-3-Clause',
  'numpy': 'BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0',
  'packaging': 'Apache-2.0 OR BSD-2-Clause',
  'pandas': 'BSD-3-Clause',
  'patsy': 'BSD-2-Clause AND PSF-2.0',
  'peewee': 'MIT',
  'pg8000': 'BSD-3-Clause',
  'platformdirs': 'MIT',
  'protobuf': 'BSD-3-Clause',
  'pyarrow': 'Apache-2.0',
  'pycparser': 'BSD-3-Clause',
  'python-calamine': 'MIT',
  'python-dateutil': 'Apache-2.0 AND BSD-3-Clause',
  'pytz': 'MIT',
  'requests': 'Apache-2.0',
  'scikit-learn': 'BSD-3-Clause',
  'scipy': 'BSD-3-Clause',
  'scramp': 'MIT-0',
  'setuptools': 'MIT',
  'six': 'MIT',
  'soupsieve': 'MIT',
  'sqlalchemy': 'MIT',
  'statsmodels': 'BSD-3-Clause',
  'ta': 'MIT',
  'threadpoolctl': 'BSD-3-Clause',
  'typing-extensions': 'PSF-2.0',
  'tzdata': 'Apache-2.0',
  'urllib3': 'MIT',
  'websockets': 'BSD-3-Clause',
  'wrapt': 'BSD-2-Clause',
  'yfinance': 'Apache-2.0',
});

// An SPDX licence id or LicenseRef-, with + for "or later"
const ID = /^[A-Za-z0-9][A-Za-z0-9.-]*\+?$/;
const OPERATORS = new Set(['AND', 'OR', 'WITH']);

/**
 * Whether an SPDX expression is allowed: an id in `licences`, an OR when one side is, and an AND
 * when every part is. An exception (WITH) adds permissions, so the licence it follows decides.
 * Undefined when `expression` isn't SPDX, such as a licence's name, a URL or "SEE LICENSE IN".
 * @param {string} expression
 * @param {readonly string[]} [licences]
 * @returns {boolean | undefined}
 */
export function allowed(expression, licences = LICENCES) {
  const tokens = expression.trim().match(/[()]|[^\s()]+/g) ?? [];
  const ids = new Set(licences.map((id) => id.toLowerCase()));
  let at = 0;
  const operator = (/** @type {string} */ name) => tokens[at]?.toUpperCase() === name && (at += 1) > 0;
  const id = () => {
    const token = tokens[at];
    return token !== undefined && ID.test(token) && !OPERATORS.has(token.toUpperCase()) ? tokens[at++] : undefined;
  };
  /** @returns {boolean | undefined} */
  const simple = () => {
    if (tokens[at] === '(') {
      at += 1;
      const value = or();
      return value !== undefined && tokens[at] === ')' && (at += 1) > 0 ? value : undefined;
    }
    const licence = id();
    if (licence === undefined) return undefined;
    if (operator('WITH') && id() === undefined) return undefined;
    return ids.has(licence.replace(/\+$/, '').toLowerCase());
  };
  /** @param {() => boolean | undefined} next @param {string} name @param {(a: boolean, b: boolean) => boolean} join */
  const list = (next, name, join) => () => {
    let value = next();
    while (value !== undefined && operator(name)) {
      const right = next();
      value = right === undefined ? undefined : join(value, right);
    }
    return value;
  };
  const and = list(simple, 'AND', (a, b) => a && b);
  /** @type {() => boolean | undefined} */
  const or = list(and, 'OR', (a, b) => a || b);
  const value = tokens.length === 0 ? undefined : or();
  return at === tokens.length ? value : undefined;
}

/** @param {string} path @param {string} folder */
const inside = (path, folder) => path === folder || path.startsWith(`${folder}/`);

/**
 * The npm packages that the repo's workspaces and the root's devDependencies install, from a
 * lockfile (v2 or v3): each workspace, or each under the scope's `include`, with its dependencies
 * of every kind, and theirs, as npm resolves them through the nested node_modules folders.
 * @param {{ packages: Record<string, any> }} lock
 * @param {Scope} [scope]
 * @returns {Found[]}
 */
export function npmPackages(lock, { include } = {}) {
  const { packages } = lock;
  const workspaces = Object.keys(packages).filter(
    (path) => path !== '' && !path.includes('node_modules/') && (include === undefined || include.some((folder) => inside(path, folder))),
  );
  /** @param {string} from @param {string} name */
  const resolve = (from, name) => {
    for (let base = from; ; ) {
      const path = `${base === '' ? '' : `${base}/`}node_modules/${name}`;
      if (packages[path] !== undefined) return packages[path].link ? packages[path].resolved : path;
      if (base === '') return undefined;
      const at = base.lastIndexOf('/node_modules/');
      base = at < 0 ? '' : base.slice(0, at);
    }
  };
  const seen = new Set();
  /** @type {string[]} */
  const queue = [];
  /** @param {string} from @param {Record<string, string> | undefined} dependencies */
  const add = (from, dependencies) => {
    for (const name of Object.keys(dependencies ?? {})) {
      const path = resolve(from, name);
      if (path !== undefined && !seen.has(path)) {
        seen.add(path);
        queue.push(path);
      }
    }
  };
  add('', packages['']?.devDependencies);
  for (const path of workspaces) {
    const { dependencies, devDependencies, optionalDependencies, peerDependencies } = packages[path];
    for (const fields of [dependencies, devDependencies, optionalDependencies, peerDependencies]) add(path, fields);
  }
  while (queue.length > 0) {
    const path = /** @type {string} */ (queue.shift());
    const entry = packages[path] ?? {};
    for (const fields of [entry.dependencies, entry.optionalDependencies, entry.peerDependencies]) add(path, fields);
  }
  return [...seen]
    .filter((path) => path.includes('node_modules/'))
    .map((path) => ({ name: path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length), version: packages[path].version, licence: packages[path].license, from: path }))
    .sort((a, b) => a.from.localeCompare(b.from));
}

/** A Python package's name, as PyPI normalizes it. */
export const normalize = (/** @type {string} */ name) => name.toLowerCase().replace(/[-_.]+/g, '-');

const REQUIREMENTS = /^requirements[^/]*\.(txt|in)$/;
const SKIPPED = new Set(['node_modules', '.venv', 'test', 'tests', 'fixtures', 'dist', '.build']);

/**
 * The Python packages that the requirements files pin or name, outside tests, fixtures, installed
 * packages and hidden folders: those in the repo, or under the scope's `include` and not its
 * `exclude`. `name==version`, or a name alone in a .in file.
 * @param {string} root
 * @param {Scope} [scope]
 * @returns {Found[]}
 */
export function pythonPackages(root, { include = ['.'], exclude = [] } = {}) {
  /** @type {string[]} */
  const files = [];
  /** @param {string} folder */
  const walk = (folder) => {
    let stat;
    try {
      stat = statSync(folder);
    } catch {
      return;
    }
    if (!stat.isDirectory()) {
      if (REQUIREMENTS.test(folder.split('/').pop() ?? '')) files.push(folder);
      return;
    }
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.isDirectory() && !SKIPPED.has(entry.name) && !entry.name.startsWith('.') && !exclude.some((path) => inside(relative(root, join(folder, entry.name)), path))) walk(join(folder, entry.name));
      else if (entry.isFile() && REQUIREMENTS.test(entry.name)) files.push(join(folder, entry.name));
    }
  };
  for (const folder of include) walk(join(root, folder));
  return files.flatMap((file) =>
    readFileSync(file, 'utf8')
      .split('\n')
      .map((line) => line.replace(/#.*/, '').trim())
      .map((line) => /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*(?:==\s*([^\s;]+))?/.exec(line))
      .filter((match) => match !== null && !match[0].startsWith('-'))
      .map((match) => {
        const name = normalize(/** @type {RegExpExecArray} */ (match)[1] ?? '');
        return { name, version: match?.[2] ?? '', licence: PYTHON[name], from: relative(root, file) };
      }),
  );
}

/**
 * What the check refuses: each npm package and Python package whose licence isn't allowed or isn't
 * SPDX, unless an exception names its name and version.
 * @param {{ root?: string, scope?: Scope, lock?: { packages: Record<string, any> }, exceptions?: Exception[] }} [options]
 * @returns {{ checked: number, refused: string[] }}
 */
export function checkLicences({ root = ROOT, scope = {}, lock, exceptions = NPM_EXCEPTIONS } = {}) {
  const npm = npmPackages(lock ?? JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')), scope);
  const python = pythonPackages(root, scope);
  /** @type {string[]} */
  const refused = [];
  for (const { name: pkg, version, licence, from } of npm) {
    const exception = exceptions.find((entry) => entry.name === pkg && entry.version === version);
    const verdict = exception === undefined ? (licence === undefined ? undefined : allowed(licence)) : allowed(exception.licence);
    if (verdict === true) continue;
    const what = exception !== undefined ? `${exception.licence}, read by hand` : licence === undefined ? 'no licence' : `"${licence}"`;
    refused.push(`npm ${pkg} ${version} (${from}): ${what}, ${verdict === false ? "which isn't allowed" : "which isn't SPDX, and no exception names its version"}`);
  }
  for (const { name: pkg, version, licence, from } of python) {
    if (licence === undefined) refused.push(`python ${pkg} ${version} (${from}): not in licences.mjs' PYTHON, which needs its licence`);
    else if (allowed(licence) !== true) refused.push(`python ${pkg} ${version} (${from}): ${licence}, which isn't allowed`);
  }
  return { checked: npm.length + python.length, refused: [...new Set(refused)] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  parseArgs({ options: {} });
  const root = process.cwd();
  const { checked, refused } = checkLicences({ root });
  if (refused.length > 0) {
    console.error(`The repo installs or pins what common/workspace/licences.mjs doesn't allow:\n${refused.join('\n')}`);
    process.exit(1);
  }
  console.log(`The repo's ${checked} packages are under allowed licences.`);
}

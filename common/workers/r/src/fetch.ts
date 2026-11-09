// Puts webR in .webr/, for the bridge's tests in Node:
//   npm run fetch --workspace @microquant/r-bridge
// It does nothing when .webr/ has webR. Otherwise it downloads webR's tarball from npm's registry,
// checks its SHA-256, and unpacks what runs R from its dist/ folder (about 47 MB): webR's
// JavaScript, R's WebAssembly and base R's library, with webR's licence. It leaves out webR's REPL,
// tests and type declarations, whose dependencies are the package's: webr.mjs and webr-worker.js
// import nothing but Node's own modules. It also puts the bridge's R packages in .webr/packages/,
// from webR's package repository, each checked against its SHA-256 (packages.ts), and fetches only
// the ones missing. It needs curl and tar.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BRIDGE_PACKAGES, packageFile, R_REPOSITORY } from './packages.ts';

/** Where webR's package goes. */
export const WEBR_DIR = fileURLToPath(new URL('../.webr/', import.meta.url));

/** Where the bridge's R packages go, under webR's folder. */
export const PACKAGES_DIR = 'packages';

/** webR 0.6.0, with R 4.6.0. */
const WEBR = {
  version: '0.6.0',
  url: 'https://registry.npmjs.org/webr/-/webr-0.6.0.tgz',
  sha256: '5821c8bd87484add59064fa13fa62a65f686032f3f64dacf4b0aa34c4325e959',
};

/** What runs R, in the package's dist/ folder. */
const FILES = ['webr.mjs', 'webr-worker.js', 'R.js', 'R.wasm', 'libRblas.so', 'libRlapack.so', 'vfs'];

function run(command: string, args: string[]): void {
  const result = spawnSync(command, args, { stdio: ['ignore', 'inherit', 'inherit'] });
  if (result.error || result.status !== 0) {
    throw new Error(`${command} failed: ${result.error?.message ?? `exit ${result.signal ?? result.status}`}`);
  }
}

/** Downloads `url` to `file`, and checks its SHA-256. */
function download(url: string, file: string, sha256: string): void {
  run('curl', ['-fsSL', '--retry', '4', '-o', file, url]);
  const actual = createHash('sha256').update(readFileSync(file)).digest('hex');
  if (actual !== sha256) {
    throw new Error(`${url} has SHA-256 ${actual}, not ${sha256}`);
  }
}

/** Fetches the bridge's R packages that `dir`'s packages/ lacks. Resolves to how many it fetched. */
function fetchPackages(dir: string = WEBR_DIR, log: (line: string) => void = console.error): number {
  const folder = join(dir, PACKAGES_DIR);
  mkdirSync(folder, { recursive: true });
  let fetched = 0;
  for (const pkg of BRIDGE_PACKAGES) {
    const file = join(folder, packageFile(pkg));
    if (existsSync(file)) {
      continue;
    }
    const url = `${R_REPOSITORY}/${packageFile(pkg)}`;
    log(`Downloading ${url}`);
    // Downloaded beside it first, so that an interrupted run leaves no half of a package
    download(url, `${file}.tmp`, pkg.sha256);
    renameSync(`${file}.tmp`, file);
    fetched += 1;
  }
  return fetched;
}

/** Fetches webR unless `dir` has it. Resolves to whether it did. */
function fetchWebR(dir: string = WEBR_DIR, log: (line: string) => void = console.error): boolean {
  if (existsSync(join(dir, 'webr.mjs'))) {
    log(`webR is in ${dir}`);
    return false;
  }
  const tmp = mkdtempSync(join(tmpdir(), 'webr-'));
  try {
    const tarball = join(tmp, 'webr.tgz');
    log(`Downloading ${WEBR.url}`);
    download(WEBR.url, tarball, WEBR.sha256);
    // Unpacked beside dir first, so that an interrupted run leaves no half of webR in it
    const staging = `${dir.replace(/\/$/, '')}.tmp`;
    rmSync(staging, { recursive: true, force: true });
    mkdirSync(staging, { recursive: true });
    run('tar', ['-xzf', tarball, '-C', staging, '--strip-components=2', ...FILES.map((file) => `package/dist/${file}`)]);
    run('tar', ['-xzf', tarball, '-C', staging, '--strip-components=1', 'package/LICENSE.md']);
    // Node runs webr-worker.js as CommonJS, as in webR's package, not as this package's modules
    writeFileSync(join(staging, 'package.json'), '{ "type": "commonjs" }\n');
    rmSync(dir, { recursive: true, force: true });
    renameSync(staging, dir.replace(/\/$/, ''));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  log(`webR ${WEBR.version} is in ${dir}`);
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    fetchWebR();
    fetchPackages();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}

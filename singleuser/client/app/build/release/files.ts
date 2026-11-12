// When a window fetches each of the release's runtime files: before the release switches (the
// install set), in the background after, or lazily, only once something first asks for it. webR's
// files are all lazy, as is the webR host's worker script, so a window fetches and caches them only
// when its first R brick runs.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HOST_PACKAGE } from '@microquant/pyodide-host/assets';
import { ENVIRONMENT_FILE } from '@microquant/pyodide-host/environment';
import { lazyPackages, wheels } from '@microquant/pyodide-host/plan';
import { WEBR_PATH } from '../../vite/webr-assets.ts';

/** What a worker loads from the assets before the host's packages: Pyodide's core, the standard library and the lock. */
export const PYODIDE_START = ['pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json'];

/** The script of the webR host's worker (src/workers.ts), which only an R brick loads. */
export const WEBR_WORKER_SCRIPT = /^assets\/webr\.worker-[\w-]+\.js$/;

/** Whether a file of the release is webR's, which a window fetches and caches only when its first R brick runs. */
export const isWebR = (file: string): boolean => file.startsWith(WEBR_PATH) || WEBR_WORKER_SCRIPT.test(file);

/** The lock's files of `name` and every package it depends on, as the lock lists them. `what` says what `name` is. */
export function lockFiles(lock: { packages: Record<string, { file_name: string; depends: string[] }> }, name: string, what = 'the host\'s package'): string[] {
  const files = new Set<string>();
  const seen = new Set<string>();
  const visit = (pkg: string, from: string) => {
    if (seen.has(pkg)) {
      return;
    }
    seen.add(pkg);
    const entry = lock.packages[pkg];
    if (entry === undefined) {
      throw new Error(`pyodide-lock.json has no ${pkg}, ${from}`);
    }
    files.add(entry.file_name);
    entry.depends.forEach((dep) => visit(dep, `which ${pkg} depends on`));
  };
  visit(name, what);
  return [...files].sort();
}

/**
 * Whether a window needs a file under pyodide/<h>/ before it switches: what a worker loads to
 * start, the managed environment's environment.json, and the libraries, both their files
 * and the wheels the build makes of them and of their sdists, such as ta. `built` names
 * those wheels in the lock. The allow-list's packages, such as scipy, wait for their first import,
 * or for a dagboard whose libraries declare them (pyodideLazy).
 */
export function pyodideInstall(assets: string, built = wheels().map((wheel) => wheel.name)): (path: string) => boolean {
  const lock = JSON.parse(readFileSync(join(assets, 'pyodide-lock.json'), 'utf8')) as Parameters<typeof lockFiles>[0];
  const install = new Set([
    ...PYODIDE_START, ...lockFiles(lock, HOST_PACKAGE), ...built.flatMap((name) => lockFiles(lock, name, 'a wheel the build makes')),
  ]);
  return (path) => install.has(path) || path === ENVIRONMENT_FILE || path.startsWith('libraries/');
}

/**
 * Whether a window caches a file under pyodide/<h>/ only when a brick first imports it, rather
 * than in the background: the managed environment's optional packages and what only they
 * need, as `names` lists them in the lock. A name the lock lacks marks nothing.
 */
export function pyodideLazy(assets: string, names = lazyPackages()): (path: string) => boolean {
  const lock = JSON.parse(readFileSync(join(assets, 'pyodide-lock.json'), 'utf8')) as Parameters<typeof lockFiles>[0];
  const lazy = new Set(names.flatMap((name) => lock.packages[name]?.file_name ?? []));
  return (path) => lazy.has(path);
}

/**
 * Whether a file under pyodide/<h>/ is one that the default sources stand in for, in a build with
 * them: the wheel of each of `libraries`, the libraries they hold, as `built` names it in the lock,
 * and its file in libraries/. The workers import those libraries' code from the commits the
 * workspace reads of their repos, and attach their R code from there too, so a window that runs the
 * app's release fetches none of their wheels. They stay in the assets, lazy, for what may still ask
 * for one: the monoserver reads a library's file to describe its bricks at the release the app
 * names, and a workspace's own code may import a library by hand where its repo couldn't be read.
 */
export function fromDefaultSources(assets: string, libraries: readonly string[], built = wheels()): (path: string) => boolean {
  const lock = JSON.parse(readFileSync(join(assets, 'pyodide-lock.json'), 'utf8')) as Parameters<typeof lockFiles>[0];
  const held = new Set(libraries);
  const files = new Set([
    ...built.flatMap((wheel) => (wheel.library !== undefined && held.has(wheel.library.name) ? lock.packages[wheel.name]?.file_name ?? [] : [])),
    ...libraries.map((name) => `libraries/${name}.json`),
  ]);
  return (path) => files.has(path);
}

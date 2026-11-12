// Runs an npm script in every workspace package that has it, several packages at a time, for the
// root's typecheck and lint. npm run --workspaces runs them one after another, which left
// PR CI's workspace checks job over its 3 minutes on a 4-core runner. From the repo root:
//   node common/workspace/run-all.mjs <script> [--jobs N] [-- <args for each package's script>]
// The packages that depend on the most others start first, since they take longest. Each package's
// output prints as one block once it finishes, and the run fails when any package fails.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { workspace } from './packages.mjs';

/**
 * @typedef {import('./packages.mjs').Package} Package
 * @typedef {{ location: string, code: number | null, output: string, seconds: number }} Result
 * @typedef {{ file: string, args: string[], cwd: string }} Command
 */

/**
 * The packages whose package.json has the script, those that depend on the most other workspace
 * packages, directly or not, first.
 * @param {string} root the repo root
 * @param {string} script
 * @returns {Package[]}
 */
export function packagesWith(root, script) {
  const { packages } = workspace(root);
  const byName = new Map(packages.map((p) => [p.name, p]));
  /** @type {Map<string, Set<string>>} */
  const reached = new Map();
  /** @param {Package} p @returns {Set<string>} */
  const dependencies = (p) => {
    let names = reached.get(p.name);
    if (names) return names;
    names = new Set();
    reached.set(p.name, names);
    for (const name of p.dependencies) {
      const dependency = byName.get(name);
      if (!dependency || dependency === p) continue;
      names.add(name);
      for (const further of dependencies(dependency)) names.add(further);
    }
    return names;
  };
  return packages
    .filter((p) => {
      const manifest = JSON.parse(readFileSync(join(root, p.location, 'package.json'), 'utf8'));
      return typeof manifest.scripts?.[script] === 'string';
    })
    .map((p) => ({ p, size: dependencies(p).size }))
    .sort((a, b) => b.size - a.size || a.p.location.localeCompare(b.p.location))
    .map(({ p }) => p);
}

/**
 * Runs npm run <script> in each package, jobs at a time, and calls done as each one finishes.
 * @param {string} root
 * @param {Package[]} packages
 * @param {{ script: string, args: string[], jobs: number, done: (result: Result) => void }} options
 * @returns {Promise<Result[]>}
 */
export function runAll(root, packages, { script, args, jobs, done }) {
  const npmArgs = ['run', '--silent', script, ...(args.length ? ['--', ...args] : [])];
  return runEach(packages, {
    command: (p) => ({ file: 'npm', args: npmArgs, cwd: join(root, p.location) }),
    jobs,
    done,
  });
}

/**
 * Runs a command for each package, jobs at a time, and calls done as each one finishes.
 * @param {Package[]} packages
 * @param {{ command: (p: Package) => Command, jobs: number, done: (result: Result) => void }} options
 * @returns {Promise<Result[]>}
 */
export async function runEach(packages, { command, jobs, done }) {
  /** @type {Result[]} */
  const results = [];
  const queue = [...packages];
  /** @param {Package} p @returns {Promise<Result>} */
  const run = (p) =>
    new Promise((resolve) => {
      const started = performance.now();
      const { file, args, cwd } = command(p);
      const child = spawn(file, args, { cwd, env: process.env });
      /** @type {Buffer[]} */
      const chunks = [];
      child.stdout.on('data', (chunk) => chunks.push(chunk));
      child.stderr.on('data', (chunk) => chunks.push(chunk));
      const finish = (/** @type {number | null} */ code, /** @type {string} */ extra = '') =>
        resolve({
          location: p.location,
          code,
          output: Buffer.concat(chunks).toString('utf8') + extra,
          seconds: (performance.now() - started) / 1000,
        });
      child.on('error', (error) => finish(1, String(error)));
      child.on('close', (code) => finish(code));
    });
  const worker = async () => {
    for (let p = queue.shift(); p; p = queue.shift()) {
      const result = await run(p);
      results.push(result);
      done(result);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(jobs, packages.length)) }, worker));
  return results;
}

async function main() {
  const dashes = process.argv.indexOf('--');
  const own = dashes < 0 ? process.argv.slice(2) : process.argv.slice(2, dashes);
  const args = dashes < 0 ? [] : process.argv.slice(dashes + 1);
  const { values, positionals } = parseArgs({
    args: own,
    allowPositionals: true,
    options: { jobs: { type: 'string', default: String(availableParallelism()) } },
  });
  const jobs = Number(values.jobs);
  if (positionals.length !== 1 || !Number.isInteger(jobs) || jobs < 1) {
    console.error('usage: node common/workspace/run-all.mjs <script> [--jobs N] [-- <args>]');
    process.exit(2);
  }
  const [script] = positionals;
  const root = process.cwd();
  const packages = packagesWith(root, script);
  console.log(`npm run ${script} in ${packages.length} packages, ${jobs} at a time`);
  const results = await runAll(root, packages, {
    script,
    args,
    jobs,
    done: ({ location, code, output, seconds }) => {
      const mark = code === 0 ? '✓' : '✗';
      process.stdout.write(`${mark} ${location} (${seconds.toFixed(1)} s)\n${output.trimEnd() ? `${output.trimEnd()}\n` : ''}`);
    },
  });
  const failed = results.filter((r) => r.code !== 0).map((r) => r.location);
  if (failed.length) {
    console.error(`npm run ${script} failed in: ${failed.sort().join(', ')}`);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();

// Runs the exhaustive-switch check (eslint.switches.mjs) over every workspace package with a
// typecheck script, several packages at a time, for the root's check:switches. From the repo root:
//   node common/workspace/check-switches.mjs [--jobs N]
// The rule reads types, so each package's run builds that package's TypeScript program. One ESLint
// process for the whole workspace held every package's program at once and took several times as
// long as a process per package, run one per CPU. The packages with the most TypeScript files,
// which take longest, start first. Each process runs from the repo root, where the config's paths
// start, and gets a larger heap than Node's default, which the app's program outgrows.
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { packagesWith, runEach } from './run-all.mjs';

/** The heap each ESLint process may use, in MB: the app's check peaks at about 3 GB. */
const HEAP_MB = 4096;

/**
 * The path of ESLint's command-line script.
 * @returns {string}
 */
function eslint() {
  const manifest = createRequire(import.meta.url).resolve('eslint/package.json');
  return join(dirname(manifest), 'bin', 'eslint.js');
}

/**
 * How many TypeScript files a folder holds, leaving out dependencies and build output.
 * @param {string} folder
 * @returns {number}
 */
function typeScriptFiles(folder) {
  let count = 0;
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!['node_modules', 'dist', 'coverage'].includes(entry.name)) count += typeScriptFiles(join(folder, entry.name));
    } else if (/\.tsx?$/.test(entry.name)) {
      count += 1;
    }
  }
  return count;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { jobs: { type: 'string', default: String(availableParallelism()) } },
  });
  const jobs = Number(values.jobs);
  if (positionals.length || !Number.isInteger(jobs) || jobs < 1) {
    console.error('usage: node common/workspace/check-switches.mjs [--jobs N]');
    process.exit(2);
  }
  const root = process.cwd();
  const config = fileURLToPath(new URL('eslint.switches.mjs', import.meta.url));
  const packages = packagesWith(root, 'typecheck')
    .map((p) => ({ p, files: typeScriptFiles(join(root, p.location)) }))
    .sort((a, b) => b.files - a.files)
    .map(({ p }) => p);
  console.log(`exhaustive switches in ${packages.length} packages, ${jobs} at a time`);
  const results = await runEach(packages, {
    command: (p) => ({
      file: process.execPath,
      args: [`--max-old-space-size=${HEAP_MB}`, eslint(), '--no-warn-ignored', '-c', config, p.location],
      cwd: root,
    }),
    jobs,
    done: ({ location, code, output, seconds }) => {
      const mark = code === 0 ? '✓' : '✗';
      process.stdout.write(`${mark} ${location} (${seconds.toFixed(1)} s)\n${output.trimEnd() ? `${output.trimEnd()}\n` : ''}`);
    },
  });
  const failed = results.filter((r) => r.code !== 0).map((r) => r.location);
  if (failed.length) {
    console.error(`exhaustive switches failed in: ${failed.sort().join(', ')}`);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();

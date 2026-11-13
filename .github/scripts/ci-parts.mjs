// The parts of ci.yml's workspace job, from the repo root:
//   node .github/scripts/ci-parts.mjs [--budget <seconds>]
// prints, for the job's strategy.matrix, {"include":[{name, packages, shard}, ...]}: the checks, the
// build, and the workspace's Vitest runs in jobs of at most --budget seconds each (120 by default,
// so that a job takes under 3 minutes with its setup). A package that takes longer than the budget
// alone gets jobs of its own, each running one of its Vitest shards ("i/n"), which the workspace's
// Vitest sequencer splits by the times in common/workspace/test-times.json; the others share jobs,
// the longest first, and their shard is "". A job's packages are folders, separated by spaces.
// Every package of the root's package.json is in one job, so a new package is tested from its first
// pull request. SECONDS are each package's Vitest times on CI's two-CPU runners, from its logs:
// update them when a package's tests grow, or when a test job takes over 3 minutes.
import { parseArgs } from 'node:util';

// Vitest's Duration on CI, in seconds
export const SECONDS = {
  'common/client/ui-core': 465,
  'singleuser/client/app': 394,
  'common/client/widgets': 92,
  'singleuser/monoserver': 77,
  'common/client/ui-kit': 43,
  'common/workspace': 22,
  'common/contracts': 7,
  'common/client/app-shell': 6,
  'singleuser/client/backend-worker': 6,
  'singleuser/samples': 6,
  'common/conformance': 3,
  // The library's checks without Pyodide or webR: about 2 s, so they share a job rather than
  // taking a runner of their own
  'singleuser/library-checks': 2,
};
// A package that SECONDS leaves out, and what each package adds for npm and Vitest to start
export const OTHER = 4;
export const START = 2;
export const BUDGET = 120;

/**
 * @typedef {{ name: string, packages: string, shard: string }} Job
 */

/**
 * The jobs for these packages: those over the budget split into shards, the rest packed into jobs
 * of at most the budget, the largest first (first-fit decreasing).
 * @param {string[]} locations package folders
 * @param {{ names?: Record<string, string>, seconds?: Record<string, number>, budget?: number }} [options]
 *   names: the short name of each folder, for the jobs' names
 * @returns {Job[]} the longest first
 */
export function planJobs(locations, { names = {}, seconds = SECONDS, budget = BUDGET } = {}) {
  const short = (/** @type {string} */ location) => names[location] ?? location.split('/').at(-1) ?? location;
  const time = (/** @type {string} */ location) => (/** @type {Record<string, number>} */ (seconds)[location] ?? OTHER) + START;
  /** @type {{ load: number, job: Job }[]} */
  const split = [];
  /** @type {{ load: number, locations: string[] }[]} */
  const bins = [];
  for (const location of [...new Set(locations)].sort((a, b) => time(b) - time(a) || a.localeCompare(b))) {
    const t = time(location);
    if (t > budget) {
      const n = Math.ceil(t / budget);
      for (let i = 1; i <= n; i++) split.push({ load: t / n, job: { name: `${short(location)} ${i}/${n}`, packages: location, shard: `${i}/${n}` } });
      continue;
    }
    const bin = bins.find((b) => b.load + t <= budget);
    if (bin) {
      bin.load += t;
      bin.locations.push(location);
    } else {
      bins.push({ load: t, locations: [location] });
    }
  }
  const packed = bins.map(({ load, locations: ls }) => ({
    load,
    job: {
      name: ls.length <= 3 ? ls.map(short).join(', ') : `${short(ls[0])} and ${ls.length - 1} more`,
      packages: ls.join(' '),
      shard: '',
    },
  }));
  return [...split, ...packed].sort((a, b) => b.load - a.load).map(({ job }) => job);
}

const { values } = parseArgs({ args: process.argv.slice(2), options: { budget: { type: 'string' } } });
const budget = values.budget ? Number(values.budget) : BUDGET;
if (!(budget > 0)) throw new Error(`--budget is a number of seconds, not ${values.budget}`);
// The workspace's packages, as common/workspace reads them for its boundary checks. It imports
// nothing from node_modules, so this runs before npm ci.
const { workspace } = await import(new URL('../../common/workspace/packages.mjs', import.meta.url).href);
/** @type {{ name: string, location: string }[]} */
const packages = workspace(process.cwd()).packages;
const names = Object.fromEntries(packages.map((p) => [p.location, p.name.replace(/^@microquant\//, '')]));
const jobs = planJobs(packages.map((p) => p.location), { names, budget });
console.log(JSON.stringify({ include: [{ name: 'checks' }, { name: 'build' }, ...jobs] }));

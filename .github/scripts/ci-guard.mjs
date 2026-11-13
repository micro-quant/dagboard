// The guard of the fast suite's budget, run daily by .github/workflows/ci-guard.yml: each job of
// ci.yml aims to finish within 3 minutes, its setup included. It reads the last week of ci.yml's
// runs on pull requests, and keeps one issue open that names each job whose median, over 3 runs or
// more, is over the budget: it opens the issue, rewrites its table each day while a job is over,
// and closes it once none is. Only the jobs in a run since ci.yml, or ci-parts.mjs, which names and
// splits the workspace job's parts, last changed on aimain count, so a job renamed or split away
// stops counting at once.
//   node .github/scripts/ci-guard.mjs
// Inputs (env): GH_TOKEN, GITHUB_REPOSITORY, GITHUB_SERVER_URL, GITHUB_RUN_ID.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/** The budget of each job, in seconds. */
export const BUDGET = 180;
/** The fewest runs of a job whose median counts. */
export const FEWEST_RUNS = 3;
/** The issue's title, by which the guard finds it again. */
export const TITLE = 'PR CI: jobs over 3 minutes';
const WORKFLOW = 'ci.yml';
/** The files that name ci.yml's jobs: the workflow, and the script that splits its workspace job. */
const JOB_FILES = [`.github/workflows/${WORKFLOW}`, '.github/scripts/ci-parts.mjs'];
const DAYS = 7;
const MOST_RUNS = 300;

/**
 * @typedef {{ name: string, started_at: string | null, completed_at: string | null }} Job
 * @typedef {{ id: number, created_at: string }} Run
 * @typedef {{ run: Run, jobs: Job[] }} RunJobs
 * @typedef {{ name: string, count: number, median: number, p90: number }} JobTimes in seconds
 */

/**
 * Seconds between two of GitHub's timestamps, 0 when one is missing.
 * @param {string | null | undefined} start
 * @param {string | null | undefined} end
 */
export function seconds(start, end) {
  if (!start || !end) return 0;
  return Math.max(0, (Date.parse(end) - Date.parse(start)) / 1000);
}

/**
 * The value at a quantile of numbers, by the nearest rank.
 * @param {number[]} values
 * @param {number} q
 */
export function quantile(values, q) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] ?? sorted[0] ?? 0;
}

/**
 * The jobs over the budget: those in a run created since `since`, skipped ones included, since a
 * job the workflow still has shows in every run, whose median over the runs in which they ran is
 * over it, slowest first. Every job counts when no run is that recent, or there's no `since`.
 * @param {RunJobs[]} runs
 * @param {{ since?: string, budget?: number }} [options]
 * @returns {JobTimes[]}
 */
export function overBudget(runs, { since, budget = BUDGET } = {}) {
  const recent = since === undefined ? [] : runs.filter(({ run }) => Date.parse(run.created_at) >= Date.parse(since));
  const current = recent.length > 0 ? new Set(recent.flatMap(({ jobs }) => jobs.map((job) => job.name))) : undefined;
  /** @type {Map<string, number[]>} */
  const times = new Map();
  for (const { jobs } of runs) {
    for (const job of jobs) {
      const s = seconds(job.started_at, job.completed_at);
      if (s > 0) times.set(job.name, [...(times.get(job.name) ?? []), s]);
    }
  }
  return [...times.entries()]
    .filter(([name]) => current === undefined || current.has(name))
    .map(([name, values]) => ({ name, count: values.length, median: quantile(values, 0.5), p90: quantile(values, 0.9) }))
    .filter((job) => job.count >= FEWEST_RUNS && job.median > budget)
    .sort((a, b) => b.median - a.median);
}

/**
 * The issue's text, for the jobs over the budget.
 * @param {JobTimes[]} over
 * @param {{ runs: number, since?: string, runUrl: string }} context
 */
export function issueBody(over, { runs, since, runUrl }) {
  return [
    `## ${over.length} job${over.length === 1 ? '' : 's'} over ${BUDGET} s`,
    '',
    `Of the last ${runs} runs of ${WORKFLOW} on pull requests, in the last ${DAYS} days, each of these jobs took more than ${BUDGET} s, its setup included, in half of its runs or more (at least ${FEWEST_RUNS} runs).`,
    ...(since ? [`Only the jobs in a run since ${WORKFLOW} or its parts last changed on aimain, at ${since}, count.`] : []),
    '',
    '| Job | Runs | Median s | p90 s |',
    '|---|---|---|---|',
    ...over.map((job) => `| ${job.name} | ${job.count} | ${job.median.toFixed(0)} | ${job.p90.toFixed(0)} |`),
    '',
    "Each job of the fast suite aims to finish within 3 minutes, its setup included. For each job above, speed it up, split it (for the workspace's tests, `SECONDS` in `.github/scripts/ci-parts.mjs`), or move what can't fit to the slow suite (`ci-slow.yml`).",
    '',
    `[ci-guard.yml](${runUrl}) keeps this issue: it rewrites this table each day while a job is over, and closes the issue once none is.`,
  ].join('\n');
}

/**
 * Runs gh, and fails with its output when it fails.
 * @param {string[]} args
 */
function gh(args) {
  const result = spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 1 << 30 });
  if (result.status !== 0) throw new Error(`gh ${args.join(' ')} failed: ${result.stderr.trim()}`);
  return result.stdout;
}

/** @param {string} path */
const api = (path) => JSON.parse(gh(['api', path]));

function main() {
  const repo = process.env.GITHUB_REPOSITORY ?? '';
  const runUrl = `${process.env.GITHUB_SERVER_URL}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`;
  const created = new Date(Date.now() - DAYS * 86_400_000).toISOString().slice(0, 10);
  /** @type {Run[]} */
  const list = [];
  for (let page = 1; list.length < MOST_RUNS; page++) {
    const query = new URLSearchParams({ event: 'pull_request', status: 'completed', created: `>=${created}`, per_page: '100', page: String(page) });
    /** @type {Run[]} */
    const runs = api(`repos/${repo}/actions/workflows/${WORKFLOW}/runs?${query}`).workflow_runs;
    list.push(...runs);
    if (runs.length < 100) break;
  }
  const runs = list.slice(0, MOST_RUNS).map((run) => ({ run, jobs: /** @type {Job[]} */ (api(`repos/${repo}/actions/runs/${run.id}/jobs?per_page=100&filter=latest`).jobs) }));
  // The newest commit on aimain, which every pull request's run is merged with, to a file that names
  // the jobs
  /** @type {string[]} */
  const changed = JOB_FILES.map((path) => api(`repos/${repo}/commits?${new URLSearchParams({ path, sha: 'aimain', per_page: '1' })}`)[0]?.commit?.committer?.date).filter(Boolean);
  /** @type {string | undefined} */
  const since = changed.sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1);
  const over = overBudget(runs, { since });
  const found = JSON.parse(gh(['issue', 'list', '--repo', repo, '--state', 'open', '--search', `"${TITLE}" in:title`, '--json', 'number,title']));
  /** @type {number | undefined} */
  const number = found.find((/** @type {{ title: string }} */ issue) => issue.title === TITLE)?.number;
  if (over.length > 0) {
    const body = issueBody(over, { runs: runs.length, since, runUrl });
    if (number !== undefined) {
      gh(['issue', 'edit', String(number), '--repo', repo, '--body', body]);
      console.log(`Issue ${number}: the table is up to date`);
    } else {
      gh(['issue', 'create', '--repo', repo, '--title', TITLE, '--body', body]);
      console.log(`Opened an issue: ${TITLE}`);
    }
    console.log(body);
  } else if (number !== undefined) {
    gh(['issue', 'comment', String(number), '--repo', repo, '--body', `No job's median is over 3 minutes in the last week, in [this run](${runUrl}). Closing.`]);
    gh(['issue', 'close', String(number), '--repo', repo, '--reason', 'completed']);
    console.log(`Issue ${number}: no job is over, closed`);
  } else {
    console.log("No job's median is over 3 minutes in the last week");
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();

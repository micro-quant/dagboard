// Replays the mq-init fixtures against a target, in test.sh's order and with its pass rules
// (mq-init's README): an expected error must match the error, an expected response must match
// the response, and a fixture with neither must succeed. A stored dagboard must also
// pass the checks in dagboard.ts. A smoke run makes only the fixtures in smoke.json, which read
// what a seeded stack holds, so it can run again on every release.

import { existsSync, statSync } from 'node:fs';
import { canonical, errorDifferences, responseDifferences } from './compare.ts';
import { checkDagboard, PUT_OBJECT } from './dagboard.ts';
import {
  DEFAULT_FIXTURES, enterpriseOnly, type Fixture, loadFixture, namesUser, parseRequestName, requestFiles, smokeFixtures,
} from './fixtures.ts';
import { applyFilter } from './filter.ts';
import { ADMIN, type Target } from './target.ts';

interface RunOptions {
  /** The fixtures folder. Default: DEFAULT_FIXTURES, this package's. */
  fixtures?: string;
  /** Run only these fixture numbers, as test.sh does with further arguments. */
  only?: string[];
  /** Skip the fixtures in enterprise-only.json. Default: the target's skipsEnterpriseOnly. */
  skipEnterpriseOnly?: boolean;
  /** Run only the fixtures in smoke.json, which change nothing. With `only`, those of them. */
  smoke?: boolean;
  /** Where progress goes, a line at a time. Default: nowhere. */
  log?: (line: string) => void;
}

interface FixtureResult {
  n: string;
  method: string;
  /** Why the fixture failed. */
  failure?: string;
  /** Why the fixture was skipped: it is enterprise-only, or the target can't run it yet. */
  skipped?: string;
}

export interface RunSummary {
  /** Every fixture considered, in run order. */
  results: FixtureResult[];
  /** How many fixtures ran, passed or failed. */
  ran: number;
  /** The numbers of the fixtures that failed. */
  failed: string[];
  ok: boolean;
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const mismatch = (what: string, differences: string[]): string =>
  `${what}\n\n${differences.map((d) => `  ${d}`).join('\n')}`;

/** Runs one fixture. Resolves to why it failed, or undefined if it passed. */
async function runFixture(target: Target, fixture: Fixture, log: (line: string) => void): Promise<string | undefined> {
  const user = fixture.user ?? ADMIN;
  let reply;
  try {
    reply = await target.call(fixture.method, fixture.request, user, { first: true });
  } catch (err) {
    return `The request failed: ${message(err)}`;
  }
  if (!reply.ok) {
    if (fixture.error === undefined) {
      return `Error: ${canonical(reply.error)}`;
    }
    const differences = errorDifferences(fixture.error, reply.error);
    if (differences.length > 0) {
      return mismatch('Mismatching Error', differences);
    }
    log('Ok (matching expected error)');
  } else if (fixture.error !== undefined) {
    return `Missing Error: expected ${canonical(fixture.error)}`;
  } else if (fixture.response !== undefined) {
    let response = reply.response;
    if (fixture.filter) {
      try {
        response = applyFilter(fixture.filter, response);
      } catch (err) {
        return message(err);
      }
    }
    const differences = responseDifferences(fixture.response, response);
    if (differences.length > 0) {
      return mismatch('Mismatching Response', differences);
    }
    log('Ok (matching expected response)');
  } else {
    log('Ok (no expected response)');
  }
  // test.sh checks a stored dagboard after a matching error too
  if (fixture.method === PUT_OBJECT) {
    return checkDagboard(target, fixture.request, user, log);
  }
  return undefined;
}

/** Replays the fixtures against `target`, one at a time and in order. */
export async function run(target: Target, options: RunOptions = {}): Promise<RunSummary> {
  const dir = options.fixtures ?? DEFAULT_FIXTURES;
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    throw new Error(`Missing directory: ${dir}`);
  }
  const log = options.log ?? (() => {});
  const skipEnterpriseOnly = options.skipEnterpriseOnly ?? target.skipsEnterpriseOnly ?? false;
  const skips = skipEnterpriseOnly ? enterpriseOnly(dir) : {};
  const smoke = options.smoke ? smokeFixtures(dir) : undefined;
  const only = options.only?.length ? new Set(options.only) : undefined;
  const entries = requestFiles(dir).map((file) => ({ file, ...parseRequestName(file) }));
  // A folder with no fixtures, such as a mistyped path, must not pass as a run with no errors
  if (entries.length === 0) {
    throw new Error(`No fixtures in: ${dir}`);
  }
  const selected = entries
    .filter(({ n }) => (!smoke || Object.hasOwn(smoke, n)) && (!only || only.has(n)));
  refuseOtherUsers(target, dir, selected, skips);

  const numbers = [...new Set(selected.map(({ n }) => n))].join(' ');
  log(smoke ? `Running the smoke tests [${numbers}] in: ${dir}`
    : only ? `Running tests [${[...only].join(' ')}] in: ${dir}` : `Running all tests in: ${dir}`);
  const results: FixtureResult[] = [];
  let enterpriseSkips = 0;
  for (const entry of selected) {
    if (Object.hasOwn(skips, entry.n)) enterpriseSkips++;
    results.push(await runEntry(target, dir, entry, skips, log));
  }
  // A number asked for that has no request file fails, so that a typo isn't a passing run
  for (const n of only ?? []) {
    if (!entries.some((entry) => entry.n === n)) {
      const failure = `No such fixture: ${n}`;
      log(`> ${n}\n\n${failure}\n`);
      results.push({ n, method: '', failure });
    }
  }
  return summarize(target, results, enterpriseSkips, log);
}

/** A fixture's request file, with the number and method its name gives. */
type Entry = { file: string; n: string; method: string };

// A target that makes every call as one caller can't run a fixture as its user, so the fixture
// would fail, or pass for the wrong reason: refuse before the first call
function refuseOtherUsers(target: Target, dir: string, selected: readonly Entry[], skips: Record<string, string>): void {
  if (target.caller === undefined) return;
  const others = [...new Set(selected
    .filter(({ n, method }) => !Object.hasOwn(skips, n) && target.skipReason?.(method) === undefined && namesUser(dir, n))
    .map(({ n }) => n))];
  if (others.length > 0) {
    throw new Error(`${others.length === 1 ? 'Fixture' : 'Fixtures'} ${others.join(' ')} run as the user in <n>.user, `
      + `but every call to ${target.name} goes as ${target.caller}: leave them out, or run them with dev tokens`);
  }
}

// Runs one fixture, or skips it as enterprise-only or as one the target can't run
async function runEntry(target: Target, dir: string, { file, n, method }: Entry, skips: Record<string, string>,
  log: (line: string) => void): Promise<FixtureResult> {
  if (Object.hasOwn(skips, n)) {
    log(`> ${n}: skipped, enterprise-only: ${skips[n]}`);
    return { n, method, skipped: `enterprise-only: ${skips[n]}` };
  }
  const reason = target.skipReason?.(method);
  if (reason !== undefined) {
    log(`> ${n}: skipped, ${reason}`);
    return { n, method, skipped: reason };
  }
  let fixture: Fixture | undefined;
  let failure: string | undefined;
  try {
    fixture = loadFixture(dir, file);
  } catch (err) {
    failure = `Can't load the fixture: ${message(err)}`;
  }
  log(`> ${n}: testing ${method}@${target.name}${fixture ? ` as ${target.caller ?? (fixture.user ?? ADMIN).email}` : ''}`);
  if (fixture) {
    failure = await runFixture(target, fixture, log);
  }
  if (failure !== undefined) {
    log(`\n${failure}\n`);
  }
  return failure === undefined ? { n, method } : { n, method, failure };
}

// Logs what the run found, and sums it up
function summarize(target: Target, results: FixtureResult[], enterpriseSkips: number, log: (line: string) => void): RunSummary {
  const failed = results.filter((r) => r.failure !== undefined).map((r) => r.n);
  const ran = results.filter((r) => r.skipped === undefined).length;
  const targetSkips = results.length - ran - enterpriseSkips;
  log('\n*** Testing Done! ***\n');
  log(`Target: ${target.name}`);
  if (enterpriseSkips > 0) {
    log(`Skipped ${enterpriseSkips} enterprise-only fixture${enterpriseSkips === 1 ? '' : 's'}`);
  }
  if (targetSkips > 0) {
    log(`Skipped ${targetSkips} fixture${targetSkips === 1 ? '' : 's'} the target can't run yet`);
  }
  if (failed.length === 1) {
    log(`There was 1/${ran} error, in test ${failed[0]}`);
  } else if (failed.length > 1) {
    log(`There were ${failed.length}/${ran} errors, in tests ${failed.join(' ')}`);
  } else if (ran === 1) {
    log('The test was Ok!');
  } else {
    log(`All ${ran} tests were Ok!`);
  }
  return { results, ran, failed, ok: failed.length === 0 };
}

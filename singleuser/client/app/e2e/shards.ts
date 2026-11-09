// The shards of a browser's tests, a reporter in playwright.config.ts. Playwright's own
// --shard cuts the tests by count into runs of consecutive tests, so one shard can take a run of
// slow files: Chromium's second, with pdf.e2e.ts and repos.e2e.ts, took 43 minutes of its job's 45
// while the others took 20 and 23. This one deals the tests out in order instead, one to each shard
// in turn, so that each shard gets about its share of every file, and of the time. The tests tagged
// @daily, which take minutes each, are dealt in a turn of their own, so that no shard gets two of
// them while another has none: Chromium's and Firefox's second shards, with Edit mode's on every
// sample, the many tabs' and a git library's, ran over their jobs' 45 minutes.
import type { FullConfig, Reporter, Suite, TestCase, TestRun } from '@playwright/test/reporter';

export default class Shards implements Reporter {
  async preprocess({ config, suite, testRun }: { config: FullConfig; suite: Suite; testRun: TestRun }): Promise<void> {
    if (!config.shard) {
      return;
    }
    testRun.skipSharding();
    for (const [test, shard] of dealt(suite.allTests(), config.shard.total)) {
      if (shard !== config.shard.current) {
        testRun.exclude(test);
      }
    }
  }

  printsToStdio(): boolean {
    return false;
  }
}

/** The tag of the tests that only the daily run has, which take minutes each. */
const DAILY = '@daily';

/**
 * Each test's shard, from 1, dealt in turn, and the tests tagged @daily in a turn of their own. A
 * skipped test takes no turn, and a serial suite's tests, which share its hooks and stop at its
 * first failure, go together, as Playwright's own shards keep them.
 */
export function dealt(tests: TestCase[], total: number): Map<TestCase, number> {
  const shards = new Map<TestCase, number>();
  const ofSuite = new Map<Suite, number>();
  const turns = { quick: 0, daily: 0 };
  for (const test of tests) {
    const serial = serialSuite(test);
    let shard = serial && ofSuite.get(serial);
    if (!shard) {
      const kind = test.tags?.includes(DAILY) ? 'daily' : 'quick';
      shard = (turns[kind] % total) + 1;
      if (test.expectedStatus !== 'skipped') {
        turns[kind]++;
      }
      if (serial) {
        ofSuite.set(serial, shard);
      }
    }
    shards.set(test, shard);
  }
  return shards;
}

/**
 * The outermost suite around the test whose tests run in order, as Playwright groups them. Its
 * reporter API doesn't say a suite's mode, so this reads the field Playwright keeps it in. Should a
 * later Playwright rename it, a serial suite's tests would only be dealt out like the others.
 */
function serialSuite(test: TestCase): Suite | undefined {
  let outermost: Suite | undefined;
  for (let suite = test.parent as Suite | undefined; suite; suite = suite.parent) {
    const mode = (suite as { _parallelMode?: string })._parallelMode;
    if (mode === 'serial' || mode === 'default') {
      outermost = suite;
    }
  }
  return outermost;
}

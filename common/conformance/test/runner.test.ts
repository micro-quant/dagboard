import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { DEFAULT_FIXTURES, requestFiles } from '../src/fixtures.ts';
import { run } from '../src/runner.ts';
import { ADMIN } from '../src/target.ts';
import { FakeTarget, fail, fixturesDir, ok, replay } from './fake-target.ts';

const hasJq = spawnSync('jq', ['--version']).status === 0;

const lines = () => {
  const log: string[] = [];
  return { log, logger: (line: string) => void log.push(line) };
};

describe('the shared fixtures, against their recorded answers', () => {
  const all = requestFiles(DEFAULT_FIXTURES).length;

  // The filter of fixture 56 needs jq
  it('all pass, every one of them where the target has no enterprise features too', async () => {
    const { log, logger } = lines();
    const summary = await run(replay(DEFAULT_FIXTURES), { log: logger });
    expect(summary.ran).toBe(all);
    expect(summary.failed).toEqual(hasJq ? [] : ['56']);
    expect((await run(replay(DEFAULT_FIXTURES), { skipEnterpriseOnly: true })).ran).toBe(all);
    if (hasJq) {
      expect(log.at(-1)).toBe(`All ${all} tests were Ok!`);
    }
  });

  it("skips the fixtures of methods the target can't run yet, and lists them with the reason", async () => {
    const replayed = replay(DEFAULT_FIXTURES);
    const target = Object.assign(new FakeTarget(replayed.call.bind(replayed), true), {
      skipReason: (method: string) => (method.startsWith('mq.dag.DagService/') ? undefined : `${method} is not served`),
    });
    const { log, logger } = lines();
    const summary = await run(target, { log: logger });
    const dagFixtures = summary.results.filter((r) => r.method.startsWith('mq.dag.DagService/'));
    expect(summary.ran).toBe(dagFixtures.length);
    expect(summary.ok).toBe(true);
    expect(target.calls.map((c) => c.method).every((m) => m.startsWith('mq.dag.DagService/'))).toBe(true);
    const unserved = summary.results.filter((r) => r.skipped && !r.skipped.startsWith('enterprise-only'));
    expect(unserved.length).toBeGreaterThan(0);
    for (const { n, method, skipped } of unserved) {
      expect(skipped).toBe(`${method} is not served`);
      expect(log).toContain(`> ${n}: skipped, ${method} is not served`);
    }
    expect(log).toContain(`Skipped ${unserved.length} fixtures the target can't run yet`);
  });

  it('runs only the fixtures asked for', async () => {
    const summary = await run(replay(DEFAULT_FIXTURES), { only: ['61', '41'] });
    expect(summary.results.map((r) => r.n)).toEqual(['41', '61']);
  });

  it('fails a fixture asked for that has no request file, as test.sh does', async () => {
    const { log, logger } = lines();
    const summary = await run(replay(DEFAULT_FIXTURES), { only: ['61', '9999', '061'], log: logger });
    expect(summary.results.map((r) => r.n)).toEqual(['61', '9999', '061']);
    expect(summary.failed).toEqual(['9999', '061']);
    expect(summary.ok).toBe(false);
    expect(log).toContain('> 9999\n\nNo such fixture: 9999\n');
    expect(log.at(-1)).toBe('There were 2/3 errors, in tests 9999 061');
  });
});

describe('run', () => {
  const dir = fixturesDir({
    '1.req.a.S.Get.json': { id: 1 }, '1.resp.json': { version: '', items: [{ name: 'a' }, { name: 'b' }] },
    '2.req.a.S.Bad.json': {}, '2.err.json': { code: 3, message: 'recorded text', details: [] },
    '3.req.a.S.Put.json': {},
  });
  const good = (method: string) =>
    method === 'a.S/Get' ? ok({ version: '', items: [{ name: 'b' }, { name: 'a' }], mtimeUtc: 'now' })
      : method === 'a.S/Bad' ? fail(3, 'new text')
        : ok({ anything: true });

  it('passes matching answers, and calls as admin', async () => {
    const target = new FakeTarget(good);
    const { log, logger } = lines();
    expect(await run(target, { fixtures: dir, log: logger })).toMatchObject({ ran: 3, failed: [], ok: true });
    expect(target.calls.map((c) => [c.method, c.user])).toEqual([['a.S/Get', ADMIN], ['a.S/Bad', ADMIN], ['a.S/Put', ADMIN]]);
    expect(log).toEqual([
      `Running all tests in: ${dir}`,
      '> 1: testing a.S/Get@fake as admin@microquant.io', 'Ok (matching expected response)',
      '> 2: testing a.S/Bad@fake as admin@microquant.io', 'Ok (matching expected error)',
      '> 3: testing a.S/Put@fake as admin@microquant.io', 'Ok (no expected response)',
      '\n*** Testing Done! ***\n', 'Target: fake', 'All 3 tests were Ok!',
    ]);
  });

  it.each([
    ['a different response', 'a.S/Get', ok({ items: [{ name: 'a' }, { name: 'b' }] }), 'Mismatching Response\n\n  $.version: missing, expected ""'],
    ['an unexpected error', 'a.S/Get', fail(5, 'gone'), 'Error: {"code":5,"details":[],"message":"gone"}'],
    ['a response instead of an error', 'a.S/Bad', ok({}), 'Missing Error: expected {"code":3,"details":[],"message":"recorded text"}'],
    ['a different error code', 'a.S/Bad', fail(13, 'recorded text'), 'Mismatching Error\n\n  $.code: got 13, expected 3'],
    ['an error where any response passes', 'a.S/Put', fail(13), 'Error: {"code":13,"details":[],"message":""}'],
  ])('fails %s', async (_, method, reply, failure) => {
    const target = new FakeTarget((m) => (m === method ? reply : good(m)));
    const { log, logger } = lines();
    const summary = await run(target, { fixtures: dir, log: logger });
    const n = { 'a.S/Get': '1', 'a.S/Bad': '2', 'a.S/Put': '3' }[method];
    expect(summary).toMatchObject({ ran: 3, failed: [n], ok: false });
    expect(summary.results.find((r) => r.n === n)?.failure).toBe(failure);
    expect(log.at(-1)).toBe(`There was 1/3 error, in test ${n}`);
  });

  it('fails a call the target can\'t make, and counts every failure', async () => {
    const summary = await run(new FakeTarget(() => Promise.reject(new Error('no route'))), { fixtures: dir });
    expect(summary.failed).toEqual(['1', '2', '3']);
    expect(summary.results[0].failure).toBe('The request failed: no route');
  });

  it("fails a fixture it can't load, and runs the rest", async () => {
    const broken = fixturesDir({ '1.req.a.S.Get.json': '{', '2.req.a.S.Get.json': {} });
    const summary = await run(new FakeTarget(() => ok({})), { fixtures: broken });
    expect(summary.failed).toEqual(['1']);
    expect(summary.results[0].failure).toMatch(/^Can't load the fixture: /);
    expect(summary.ran).toBe(2);
  });

  it('calls as the user in <n>.user, the dagboard checks too', async () => {
    const target = new FakeTarget(() => ok({}));
    const { log, logger } = lines();
    await run(target, {
      fixtures: fixturesDir({
        '1.req.mq.object_store.SimpleObjectStore.PutObject.json': { object: { '@type': 'mq.dagboard.Dagboard', dag: {} } },
        '1.user': ' user@example.com\n',
      }),
      log: logger,
    });
    expect(target.calls.map((c) => c.user)).toEqual([{ email: 'user@example.com' }, { email: 'user@example.com' }]);
    expect(log[1]).toBe('> 1: testing mq.object_store.SimpleObjectStore/PutObject@fake as user@example.com');
  });

  it("marks each fixture's first call, which a target may give longer, and not the dagboard checks' calls", async () => {
    const target = new FakeTarget((method) => ok(method === 'mq.dag.DagService/Validate' ? { items: {} } : {}));
    await run(target, {
      fixtures: fixturesDir({
        '1.req.mq.object_store.SimpleObjectStore.PutObject.json': { object: { '@type': 'mq.dagboard.Dagboard', dag: {} } },
        '2.req.a.S.Get.json': {},
      }),
    });
    expect(target.calls.map((c) => [c.method, c.options])).toEqual([
      ['mq.object_store.SimpleObjectStore/PutObject', { first: true }],
      ['mq.dag.DagService/Validate', undefined],
      ['a.S/Get', { first: true }],
    ]);
  });

  it('runs only the smoke ones with smoke, and refuses a smoke list with a write', async () => {
    const smokeDir = (smoke: unknown) => fixturesDir({
      '1.req.a.S.Get.json': {}, '2.req.a.S.Put.json': {}, '3.req.a.S.Compute.json': {}, 'smoke.json': smoke,
    });
    const target = new FakeTarget(() => ok({}));
    expect((await run(target, { fixtures: smokeDir({ 1: 'a read', 3: 'a compute' }), smoke: true })).results.map((r) => r.n))
      .toEqual(['1', '3']);
    const writes = smokeDir({ 1: 'a read', 2: 'a write' });
    await expect(run(target, { fixtures: writes, smoke: true })).rejects.toThrow("smoke.json lists 2, whose a.S/Put call isn't a read");
    const missing = smokeDir({ 4: 'none' });
    await expect(run(target, { fixtures: missing, smoke: true })).rejects.toThrow(`smoke.json lists 4, which isn't a fixture in ${missing}`);
    expect(target.calls.map((c) => c.method)).toEqual(['a.S/Get', 'a.S/Compute']);
  });

  it('calls as the target\'s caller, and refuses a fixture with a user for it, unless it\'s skipped', async () => {
    const withUser = fixturesDir({ '1.req.a.S.Get.json': {}, '2.req.a.S.Get.json': {}, '2.user': 'user@example.com' });
    const target = Object.assign(new FakeTarget(() => ok({})), { caller: 'the caller' });
    const { log, logger } = lines();
    expect((await run(target, { fixtures: withUser, only: ['1'], log: logger })).ok).toBe(true);
    expect(log[1]).toBe('> 1: testing a.S/Get@fake as the caller');
    await expect(run(target, { fixtures: withUser })).rejects.toThrow('Fixture 2 run as the user in <n>.user');
    const skipping = Object.assign(target, { skipReason: () => 'not served' });
    expect((await run(skipping, { fixtures: withUser })).ran).toBe(0);
  });

  it('skips the fixtures in enterprise-only.json when asked, or when the target has none, with the reason', async () => {
    const dir = fixturesDir({ '1.req.a.S.Get.json': {}, '2.req.a.S.Get.json': {}, 'enterprise-only.json': { 2: 'orgs' } });
    for (const summary of [
      await run(new FakeTarget(() => ok({})), { fixtures: dir, skipEnterpriseOnly: true }),
      await run(new FakeTarget(() => ok({}), true), { fixtures: dir }),
    ]) {
      expect(summary.results).toEqual([{ n: '1', method: 'a.S/Get' }, { n: '2', method: 'a.S/Get', skipped: 'enterprise-only: orgs' }]);
      expect(summary.ran).toBe(1);
    }
    expect((await run(new FakeTarget(() => ok({})), { fixtures: dir })).ran).toBe(2);
  });

  it('reports a missing folder', async () => {
    await expect(run(new FakeTarget(() => ok({})), { fixtures: '/no/such/fixtures' })).rejects.toThrow('Missing directory: /no/such/fixtures');
  });

  it('reports a folder with no fixtures', async () => {
    const empty = fixturesDir({ 'notes.txt': 'not a fixture' });
    await expect(run(new FakeTarget(() => ok({})), { fixtures: empty })).rejects.toThrow(`No fixtures in: ${empty}`);
  });

  describe.skipIf(!hasJq)('with a filter', () => {
    const filtered = fixturesDir({
      '1.req.a.S.List.json': {}, '1.resp.json': { items: { keep: 1 } },
      '1.filter.jq': '{items: (.items | with_entries(select(.key | test("^keep"))))}',
    });

    it('compares what the filter keeps', async () => {
      expect((await run(new FakeTarget(() => ok({ items: { keep: 1, drop: 2 } })), { fixtures: filtered })).ok).toBe(true);
      expect((await run(new FakeTarget(() => ok({ items: { keep: 2 } })), { fixtures: filtered })).ok).toBe(false);
    });

    it('fails when jq does', async () => {
      const summary = await run(new FakeTarget(() => ok([])), { fixtures: filtered });
      expect(summary.results[0].failure).toMatch(/^jq failed on .*1\.filter\.jq/);
    });
  });
});

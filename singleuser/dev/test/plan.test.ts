import { describe, expect, it } from 'vitest';
import { MODES, plan, Refused, shown, SHOWN_CHANGES, type Facts, type Mode, type Options, type Plan } from '../src/plan.ts';

/** A machine with the workspace installed, the assets built and CPython 3.14. */
const READY: Facts = { installed: true, assets: true, python: '3.14' };

/** The plan as shell lines, with `&` before the steps that run side by side. */
function lines(mode: Mode, options: Options = {}, facts: Facts = READY): string[] {
  return plan(mode, options, facts).flatMap((item: Plan[number]) =>
    Array.isArray(item) ? item.map((step) => `& ${shown(step)}`) : [shown(item)],
  );
}

const FETCH = 'npm run fetch --workspace @microquant/bridge-core-pyodide';
const ASSETS = 'npm run build:assets --workspace @microquant/pyodide-host';

describe('plan', () => {
  it('serves the app in the dev server', () => {
    expect(lines('dev')).toEqual(['npm run dev --workspace @microquant/app']);
  });

  it('installs the workspace and builds the assets first when they are missing', () => {
    expect(lines('dev', {}, { installed: false, assets: false, python: '3.14' })).toEqual([
      'npm ci',
      FETCH,
      ASSETS,
      'npm run dev --workspace @microquant/app',
    ]);
  });

  it('builds the assets again, with another Python, when asked', () => {
    expect(lines('dev', { rebuildAssets: true, python: 'python3.14', install: true })).toEqual([
      'npm ci',
      FETCH,
      `${ASSETS} -- --python python3.14`,
      'npm run dev --workspace @microquant/app',
    ]);
  });

  it("builds the assets again when the host's code changed since they were built", () => {
    const stale = { ...READY, assetsStale: true };
    expect(lines('dev', {}, stale)).toEqual([FETCH, ASSETS, 'npm run dev --workspace @microquant/app']);
    expect(plan('dev', {}, stale)[1]).toMatchObject({ label: "The Pyodide host's code changed: building its assets again" });
    expect(lines('release', {}, stale).slice(0, 2)).toEqual([FETCH, ASSETS]);
    expect(lines('dev', { noPython: true }, stale)).toEqual(['npm run dev --workspace @microquant/app']);
    expect(() => plan('dev', {}, { ...stale, python: '3.12' })).toThrow(/^The Pyodide host's code changed since its assets were built, and they build with CPython 3\.14/);
  });

  it('runs without the assets with --no-python', () => {
    expect(lines('dev', { noPython: true }, { installed: true, assets: false })).toEqual(['npm run dev --workspace @microquant/app']);
  });

  it('refuses to build the assets without CPython 3.14, such as with the 3.13 of Pyodide 0.29', () => {
    expect(() => plan('dev', {}, { installed: true, assets: false, python: '3.13' })).toThrow(/CPython 3\.14, and python3 is 3\.13: name one with --python/);
    expect(() => plan('assets', { python: 'py' }, { ...READY, python: undefined })).toThrow(/py is missing/);
  });

  it('listens where it is told, on a port it keeps', () => {
    expect(lines('dev', { host: '0.0.0.0', port: 3001 })).toEqual([
      'npm run dev --workspace @microquant/app -- --port 3001 --strictPort --host 0.0.0.0',
    ]);
  });

  it('builds the app, then previews it', () => {
    expect(lines('preview', { port: 8000 })).toEqual([
      'npm run build --workspace @microquant/app',
      'npm run preview --workspace @microquant/app -- --port 8000 --strictPort',
    ]);
  });

  it('builds the release from the built assets, then previews it', () => {
    expect(lines('release')).toEqual([
      'npm run build:release --workspace @microquant/app -- --assets singleuser/workers/pyodide-host/dist --quality 1',
      'npm run preview --workspace @microquant/app',
    ]);
    expect(() => plan('release', { noPython: true }, READY)).toThrow(Refused);
  });

  it('runs the site beside the app, naming it', () => {
    expect(lines('site', { host: '0.0.0.0' })).toEqual([
      '& npm run dev --workspace @microquant/app -- --port 5173 --strictPort --host 0.0.0.0',
      '& SITE_APP_URL=http://localhost:5173/ npm run dev --workspace @microquant/site -- --port 5174 --strictPort --host 0.0.0.0',
    ]);
  });

  it('builds the assets in the assets mode, even when they are there', () => {
    expect(lines('assets')).toEqual([FETCH, ASSETS]);
  });

  it('checks the workspace, and the slower suites when asked', () => {
    const checks = ['npm run typecheck', 'npm run lint', 'npm test'];
    expect(lines('test', {}, { installed: true, assets: false })).toEqual(checks);
    // the suites on Pyodide build the assets themselves
    expect(lines('test', { pyodide: true, e2e: true }, { installed: true, assets: false, python: '3.14' })).toEqual([
      ...checks,
      'npm run test:pyodide',
      'npm run e2e --workspace @microquant/app',
    ]);
    expect(lines('test', { e2e: true, browser: 'chromium' }, { installed: true, assets: false, python: '3.14' })).toEqual([
      ...checks,
      FETCH,
      ASSETS,
      'npm run e2e --workspace @microquant/app -- --project chromium',
    ]);
  });

  it("refuses the test mode's options in another mode", () => {
    expect(() => plan('dev', { e2e: true }, READY)).toThrow(/for the test mode/);
    expect(() => plan('test', { browser: 'webkit' }, READY)).toThrow(/add --e2e/);
  });

  it("refuses an install that package-lock.json doesn't record, in every mode, naming what differs", () => {
    const changes = ['node_modules/@tiptap/extension-text-style is 3.0.1, and package-lock.json has 2.11.2'];
    for (const mode of MODES) {
      expect(() => plan(mode, {}, { ...READY, changes })).toThrow(Refused);
    }
    expect(() => plan('dev', {}, { ...READY, changes })).toThrow(
      'Dependencies changed since your last install: run `npm ci`, or add --install.\n' +
        '  node_modules/@tiptap/extension-text-style is 3.0.1, and package-lock.json has 2.11.2',
    );
    const many = Array.from({ length: SHOWN_CHANGES + 2 }, (_, i) => `node_modules/p${i} isn't installed`);
    expect(() => plan('dev', {}, { ...READY, changes: many })).toThrow(/p4 isn't installed\n {2}and 2 more$/);
  });

  it('installs again with --install when the install changed', () => {
    expect(lines('dev', { install: true }, { ...READY, changes: ["node_modules/@microquant/widget-sdk isn't installed"] })).toEqual([
      'npm ci',
      'npm run dev --workspace @microquant/app',
    ]);
  });
});

describe('shown', () => {
  it('quotes what a shell would split', () => {
    expect(shown({ label: '', command: ['echo', "it's", 'a b'], env: { A: 'x y' } })).toBe(`A='x y' echo 'it'\\''s' 'a b'`);
  });
});

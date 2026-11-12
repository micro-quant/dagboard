// The fixtures of the samples' tests, gallery.test.tsx and gallery.slow.test.tsx, on the app's
// harness: a fixture index of two samples, with their bundles and Prices' picture in the app's
// samples/, which a stub of fetch serves before each test, and the window's StorageManager, which
// records the requests to keep the workspace. A test file that imports this module gives the page
// Node's Uint8Array first, in its own vi.hoisted, since fflate tells a file's bytes from a folder by
// instanceof.
import { create, fromJson, type JsonValue } from '@bufbuild/protobuf';
import { DagResultsSchema } from '@microquant/contracts/shared/dag';
import { DagboardSchema, type DagboardJson } from '@microquant/contracts/shared/dagboard';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { writeBundle } from '@microquant/monoserver/bundles';
import { PYODIDE_PYTHON } from '@microquant/monoserver/runtimes';
import { navigated } from '@microquant/ui-core/core/router-testing.ts';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import type { Sample } from '../src/samples.ts';
import { click, eventually, find, openSettingsFromSidebar, store, typeInto, type OpenApp } from './app.tsx';

export const DAGBOARD = settingsAndLayouts as unknown as DagboardJson;

export const SAMPLES: Sample[] = [
  {
    id: 'Prices',
    file: 'prices',
    line: 'Made-up prices, with indicators.',
    tags: ['sample', 'markets'],
    credit: 'The data is made up.',
    licence: 'None needed.',
    category: 'Finance',
    bundle: 'prices.zip',
    preview: 'prices.svg',
    chart: 'candles',
  },
  {
    id: 'Euro rates',
    file: 'euro-rates',
    line: 'Ten currencies per euro.',
    tags: ['sample', 'fx'],
    credit: 'From the ECB.',
    licence: 'Free to reuse.',
    category: 'Science and weather',
    bundle: 'euro-rates.zip',
  },
];
export const [PRICES, RATES] = SAMPLES as [Sample, Sample];
/** The pictures of Prices, as the build draws it, and of the user's copy. */
export const PRICES_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 100" fill="none"><rect x="8" y="10" width="6" height="80" fill="#2F8F94"/></svg>';
export const MINE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 100" fill="none"><polyline points="8,90 232,10" stroke="#2F8F94"/></svg>';

/** The sample's bundle, as the build packs it: its dagboard, described as it ships, and its snapshot. */
export const bundleOf = (sample: Sample) =>
  writeBundle({
    build: '0.0.0-test',
    runtimes: [PYODIDE_PYTHON],
    dagboards: [
      {
        id: sample.id,
        dagboard: fromJson(DagboardSchema, DAGBOARD as JsonValue),
        searchMetadata: { singleValue: { description: `${sample.id}, as it ships` }, multiValue: { tags: { items: sample.tags } } },
        snapshot: create(DagResultsSchema),
      },
    ],
    functions: [],
    data: [],
  });

/** The app's samples/ folder, by file name. */
export let files: Map<string, Uint8Array>;
/** The paths the page fetched. */
export let fetched: string[];

beforeEach(() => {
  files = new Map([
    ['index.json', new TextEncoder().encode(JSON.stringify({ samples: SAMPLES }))],
    ...SAMPLES.map((sample): [string, Uint8Array] => [sample.bundle, bundleOf(sample)]),
    ['prices.svg', new TextEncoder().encode(PRICES_SVG)],
  ]);
  fetched = [];
  // The app's own samples/, and nothing else
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      fetched.push(url.pathname);
      const body = url.origin === location.origin && url.pathname.startsWith('/samples/') ? files.get(url.pathname.slice('/samples/'.length)) : undefined;
      return body === undefined ? new Response('Not found', { status: 404, statusText: 'Not Found' }) : new Response(body.slice());
    }),
  );
});

export const ref = (sample: Sample) => ({ org: '_root', bucket: '_private', id: sample.id });
const buttonsOf = (element: Element | undefined) => [...(element?.querySelectorAll('a, button') ?? [])].map((it) => it.textContent);

/** Each dagboard the workspace holds, by id, with its description. */
export async function descriptions() {
  const dagboards = await store.list('mq.dagboard.Dagboard');
  return Object.fromEntries(dagboards.map(({ id, metadata }) => [id, metadata.searchMetadata?.singleValue?.description]));
}

/** Waits until the page is at `pathname`. */
export const landsOn = (router: { state: { location: { pathname: string } } }, pathname: string) =>
  eventually(() => expect(router.state.location.pathname).toBe(pathname));

/**
 * What the page asked of the window's StorageManager, which keeps the workspace once asked, if it
 * grants. Each test of a describe that calls `withStorage()` starts with nothing asked, the
 * workspace not kept, and a StorageManager that grants.
 */
export const storage = { asked: [] as string[], persisted: false, grants: true };

/** The window's StorageManager, with persist() unless left out. */
export function defineStorage({ persist = true } = {}) {
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: {
      persisted: async () => storage.persisted,
      ...(persist && {
        persist: async () => {
          storage.asked.push('persist');
          storage.persisted ||= storage.grants;
          return storage.persisted;
        },
      }),
      estimate: async () => ({ usage: 1_500_000, quota: 2_000_000_000 }),
    },
  });
}

/** Gives each test of the describe it's called in the window's StorageManager, and takes it away after. */
export function withStorage() {
  beforeEach(() => {
    storage.asked = [];
    storage.persisted = false;
    storage.grants = true;
    defineStorage();
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, 'storage');
  });
}

/** Saves a new dagboard as `name`, with an input in it, as the user does on the dagboard page. */
export async function saveNew(router: OpenApp['router'], name: string) {
  await navigated(router, () => router.navigate({ to: '/dagboards/$dashboardId', params: { dashboardId: '_new' } }));
  // Save shows once the dagboard has a change
  await click(await find('[data-tour="dagboard-add-floating"]'));
  await click(await find('[data-tour="dagboard-add-input"]'));
  await click(await find('[data-tour="input-widget-card-text-input"]'));
  await click(await find('[data-tour="node-editor-save-button"]'));
  await click(await find('[data-tour="save-dashboard-button"]'));
  await typeInto(await find<HTMLInputElement>('input[data-tour="save-dashboard-name-input"]'), name);
  await click(await find('[data-tour="save-dashboard-form-save-button"]'));
  await eventually(async () => expect(Object.keys(await descriptions())).toContain(name));
  // The save ends with the move to the saved dagboard: a navigation before that lands first,
  // and the save then takes the page back here
  await landsOn(router, `/dagboards/${name}`);
}

/** Opens Settings' Storage, from the sidebar. */
export const openStorageSettings = () => openSettingsFromSidebar('storage');
/** The text of the element with the test id `testId`. */
export const row = (testId: string) => document.querySelector(`[data-testid="${testId}"]`)?.textContent;
/** Workspace storage's buttons, in Settings' Storage. */
export const keptButtons = () => buttonsOf(document.querySelector('[data-testid="workspace-storage"]') ?? undefined);

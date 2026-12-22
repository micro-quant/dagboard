// @vitest-environment jsdom
// The workspace's download on the real backend: Download workspace, in Settings' Storage, downloads
// the workspace as a .zip named for the day, with every dagboard, the user's settings and the
// appearance, and never the AI key; nothing in the app imports it. Also the warning on the first
// save, whose link opens Storage, and which a new tab doesn't show again.
import { click, closeApp, eventually, find, openApp, openSettingsFromSidebar, store, typeInto, type OpenApp } from './app.tsx';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import { toAppearance } from '@microquant/model/core/utils/converters/appearance-converter';
import { defaultValuesOf } from '@microquant/ui-core/core/appearance/default-values.ts';
import { navigated } from '@microquant/ui-core/core/router-testing.ts';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { unzipSync } from 'fflate';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_APPEARANCE } from '../src/appearance.ts';

// A dagboard with two tabs, whose brick the workspace doesn't have
const DAGBOARD = settingsAndLayouts as unknown as DagboardJson;
const PRICES = { org: '_root', bucket: '_private', id: 'prices' };
const RATES = { org: '_root', bucket: '_private', id: 'rates' };

// jsdom's page has its own Uint8Array, while TextEncoder, structured clones and MessageChannel give
// Node's, and fflate, which zips bundles, tells a file's bytes from a folder by instanceof. A
// browser has one Uint8Array, so the page gets Node's before the monoserver loads.
vi.hoisted(() => {
  globalThis.Uint8Array = Object.getPrototypeOf(new TextEncoder().encode('')).constructor;
});

const today = () => {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

/** The bytes of a Blob, which jsdom reads only with FileReader. */
const bytesOf = (blob: Blob) =>
  new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });

// What the page downloaded: each anchor clicked on an object URL, with its file's name and blob
let downloads: { name: string; blob: Blob }[];

beforeEach(() => {
  downloads = [];
  const blobs = new Map<string, Blob>();
  // jsdom has no object URLs
  Object.assign(URL, {
    createObjectURL: (blob: Blob) => {
      const url = `blob:test/${blobs.size}`;
      blobs.set(url, blob);
      return url;
    },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    const blob = blobs.get(this.href);
    if (blob !== undefined) downloads.push({ name: this.download, blob });
  });
});

afterEach(() => {
  // @ts-expect-error the test added them
  delete URL.createObjectURL;
  // @ts-expect-error as above
  delete URL.revokeObjectURL;
});

/** Waits for the one download the page makes, and answers its file's name and bytes. */
async function downloaded(): Promise<{ name: string; bytes: Uint8Array }> {
  const [download] = await eventually(() => {
    expect(downloads).toHaveLength(1);
    return downloads.splice(0);
  });
  return { name: download!.name, bytes: await bytesOf(download!.blob) };
}

/** Each dagboard the workspace holds, by id, with its description. */
async function descriptions() {
  const dagboards = await store.list('mq.dagboard.Dagboard');
  return Object.fromEntries(
    dagboards.map(({ id, metadata }) => [id, metadata.searchMetadata?.singleValue?.description]),
  );
}

/** Downloads the workspace with Download workspace, in Settings' Storage, opened from the sidebar's gear. */
async function downloadWorkspace() {
  await openSettingsFromSidebar('storage');
  await click(await find('[data-testid="download-workspace"]'));
}

describe("the workspace downloaded from Settings' Storage", () => {
  it('holds every dagboard, in a .zip named for the day', async () => {
    const { backend } = await openApp('/~');
    await backend.dagboardRepository.put(PRICES, DAGBOARD, { singleValue: { description: 'Prices' } });
    await backend.dagboardRepository.put(RATES, DAGBOARD, { singleValue: { description: 'Rates' } });
    closeApp();

    await openApp('/dagboards');
    await find('.dashboard-card');
    await downloadWorkspace();
    const { name, bytes } = await downloaded();
    expect(name).toBe(`workspace-${today()}.zip`);
    expect(Object.keys(unzipSync(bytes)).filter((path) => path.startsWith('dagboards/')).sort()).toEqual([
      'dagboards/prices.dgb',
      'dagboards/rates.dgb',
    ]);
  });
});

describe("the first save's warning", () => {
  const warning = () =>
    [...document.querySelectorAll('.mantine-Notification-root')].find((element) => element.textContent?.includes('kept only in this browser'));

  /** Saves a new dagboard named `name` from its page, as the user does. */
  async function saveNew(router: OpenApp['router'], name: string) {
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
    await eventually(() => expect(router.state.location.pathname).toBe(`/dagboards/${name}`));
  }

  it('says once, on the first save, that the dagboards are kept only in this browser, whose link opens Storage, and a new tab knows it showed', async () => {
    const { router } = await openApp('/~');
    expect(warning()).toBeUndefined();

    await saveNew(router, 'Mine');
    await eventually(() => expect(warning()?.textContent).toContain('Your dagboards are kept only in this browser'));
    await click(await find('.mantine-Notification-root button', 'Back up in Storage'));
    await find('[data-section="storage"][aria-current="true"]');
    await eventually(() => expect(warning()).toBeUndefined());
    // When it showed is kept in the workspace's settings, so a new tab knows of it
    await eventually(async () => {
      const [settings] = await store.list('mq.settings.UserSettings');
      expect(JSON.stringify(settings?.object)).toContain('firstSaveWarning');
    });

    // A new tab's first save doesn't warn again
    closeApp();
    const next = await openApp('/~');
    await saveNew(next.router, 'Other');
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(warning()).toBeUndefined();
  });
});

describe("the workspace's settings and appearance", () => {
  const KEY = 'sk-ant-api03-bundle-test-key-0123456789';
  const scheme = () => document.documentElement.getAttribute('data-mantine-color-scheme');
  const contains = (bytes: Uint8Array, text: string) => Buffer.from(bytes).includes(Buffer.from(text));
  const PRIMARY = '#5a2d82';

  it('go with its download, and the AI key never does', async () => {
    const { backend } = await openApp('/~');
    await backend.dagboardRepository.put(PRICES, DAGBOARD, { singleValue: { description: 'Prices' } });
    await backend.assistantKey.set({ key: KEY });
    closeApp();

    // The user picks the dark scheme in Settings, where the browser prefers light, and another
    // primary color in the appearance panel, which saves every field
    await openApp('/dagboards');
    await find('.dashboard-card');
    await openSettingsFromSidebar('appearance');
    await click(await find('.mantine-SegmentedControl-label', 'Dark'));
    await eventually(() => expect(scheme()).toBe('dark'));
    const { backend: tab } = await openApp('/dagboards');
    await tab.settingsRepository.saveAppearance('_root', toAppearance({ ...defaultValuesOf(APP_APPEARANCE.fields), primaryColor: PRIMARY }));
    await find('.dashboard-card');
    await downloadWorkspace();
    const { bytes } = await downloaded();

    // Neither the bundle, nor any file in it, holds the key
    expect(contains(bytes, KEY)).toBe(false);
    for (const [path, file] of Object.entries(unzipSync(bytes))) {
      expect(contains(file, KEY), path).toBe(false);
    }
    const files = unzipSync(bytes);
    expect(Object.keys(files).filter((path) => path.startsWith('.dagboard/settings/'))).toEqual([
      '.dagboard/settings/appearance.json',
      '.dagboard/settings/user.json',
    ]);
    expect(new TextDecoder().decode(files['.dagboard/settings/appearance.json']).toLowerCase()).toContain(PRIMARY);
  });
});

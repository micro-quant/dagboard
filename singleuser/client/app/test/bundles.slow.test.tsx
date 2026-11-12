// @vitest-environment jsdom
// Export and import: ui-core's flows on the real backend. The workspace
// downloaded from Settings' Privacy and restored into another workspace from the import's modal,
// which Settings doesn't open, a bundle that isn't a backup refused there, since dagboards from
// outside come only from a repo or a folder, the user's own dagboard kept or replaced, a newer
// format refused, and the warning on the first save, whose link opens Storage, and which a new
// tab doesn't show again. Also the user's settings and the appearance, which the
// workspace's bundle carries and the AI key never reaches.
import { click, closeApp, connect, eventually, find, newWorkspace, openApp, openSettingsFromSidebar, store, typeInto, type OpenApp } from './app.tsx';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import { READ_FORMAT } from '@microquant/monoserver/bundles';
import { toAppearance } from '@microquant/model/core/utils/converters/appearance-converter';
import { defaultValuesOf } from '@microquant/ui-core/core/appearance/default-values.ts';
import useOverlayStore from '@microquant/ui-core/core/hooks/useOverlayStore.ts';
import { navigated } from '@microquant/ui-core/core/router-testing.ts';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { strToU8, unzipSync, zipSync } from 'fflate';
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

/** Picks `bytes` in the import's file field, as the user does from the file chooser. */
async function pickFile(name: string, bytes: Uint8Array) {
  const input = await find<HTMLInputElement>('.mantine-Modal-content input[type="file"]');
  // jsdom's File has no arrayBuffer()
  const file = Object.assign(new File([bytes as Uint8Array<ArrayBuffer>], name), {
    arrayBuffer: async () => bytes.slice().buffer,
  });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

const hrefOf = (element: Element) => element.getAttribute('href')?.split('?')[0];
const texts = (selector: string) => [...document.querySelectorAll(selector)].map((element) => element.textContent);

/** Each dagboard the workspace holds, by id, with its description. */
async function descriptions() {
  const dagboards = await store.list('mq.dagboard.Dagboard');
  return Object.fromEntries(
    dagboards.map(({ id, metadata }) => [id, metadata.searchMetadata?.singleValue?.description]),
  );
}

/** Exports the workspace with Download your data, in Settings' Privacy, opened from the sidebar's gear. */
async function exportWorkspace() {
  await openSettingsFromSidebar('privacy');
  await click(await find('[data-testid="download-data"]'));
}

/** Opens the import's modal, Restore from a backup, which Settings doesn't offer, from the overlay store. */
async function restore() {
  await act(async () => useOverlayStore.getState().setActiveOverlay({ type: 'importBundle' }));
  await find('.mantine-Modal-title', 'Restore from a backup');
}

describe('a bundle from outside', () => {
  it("isn't restored from Data, which says to add a source, and writes nothing", async () => {
    const { backend } = await openApp('/');
    await backend.dagboardRepository.put(PRICES, DAGBOARD, { singleValue: { description: 'Prices' } });
    // A dagboard's bundle, as Share's export of an earlier release wrote it, which isn't a backup
    const bytes = await backend.bundles!.export(['prices']);
    closeApp();

    newWorkspace();
    const { text } = await openApp('/dagboards');
    await restore();
    await pickFile(`prices-${today()}.zip`, bytes);
    await find('[data-testid="bundle-outside"]');
    expect(text()).toContain("isn't a backup that Export workspace wrote, so it isn't restored");
    expect(texts('.mantine-Modal-content button')).not.toContain('Import');
    expect(texts('.mantine-Modal-content button')).not.toContain('Open');
    await click(await find('button', 'Import from a repo or folder…'));
    await find('.mantine-Modal-title', 'Import from a repo or folder');
    expect(await store.list('mq.dagboard.Dagboard')).toEqual([]);
  });
});

describe("the workspace downloaded from Settings' Privacy", () => {
  it('holds every dagboard, which a new workspace restores from its own Data and opens', async () => {
    const { backend } = await openApp('/');
    await backend.dagboardRepository.put(PRICES, DAGBOARD, { singleValue: { description: 'Prices' } });
    await backend.dagboardRepository.put(RATES, DAGBOARD, { singleValue: { description: 'Rates' } });
    closeApp();

    await openApp('/dagboards');
    await find('.dashboard-card');
    await exportWorkspace();
    const { name, bytes } = await downloaded();
    expect(name).toBe(`workspace-${today()}.zip`);

    newWorkspace();
    await openApp('/dagboards');
    await restore();
    await pickFile(name, bytes);
    await eventually(() =>
      expect(texts('[data-testid="bundle-dagboard"]')).toEqual(['pricesPrices', 'ratesRates']),
    );
    await click(await find('button', 'Import'));
    await eventually(() => expect(document.querySelector('[data-testid="bundle-imported"]')).not.toBeNull());
    // Two came in, so there's no one dagboard to open
    expect(texts('button')).not.toContain('Open prices');
    await click(await find('button', 'Done'));

    await eventually(() => expect(document.querySelectorAll('.dashboard-card')).toHaveLength(2));
    expect(Object.values(await descriptions()).sort()).toEqual(['Prices', 'Rates']);

    // A card is a plain link, so the dagboard opens as a page load opens it
    expect([...document.querySelectorAll('.dashboard-card')].map(hrefOf).sort()).toEqual([
      '/dagboards/prices',
      '/dagboards/rates',
    ]);
    const { text } = await openApp('/dagboards/rates');
    await eventually(() => expect(text()).toContain('Upper case'));
  });
});

describe("a bundle with the workspace's own dagboard", () => {
  it('keeps the workspace\'s by default, and replaces it when the user chooses to', async () => {
    const theirs = connect();
    await theirs.dagboardRepository.put(PRICES, DAGBOARD, { singleValue: { description: 'Theirs' } });
    const bytes = await theirs.bundles.export();

    newWorkspace();
    const { backend } = await openApp('/');
    await backend.dagboardRepository.put(PRICES, DAGBOARD, { singleValue: { description: 'Mine' } });
    closeApp();
    const importIt = async () => {
      await restore();
      await pickFile('theirs.zip', bytes);
      await eventually(() =>
        expect(texts('[data-testid="bundle-dagboard"]')).toEqual(['pricesin your workspaceTheirs']),
      );
    };

    await openApp('/dagboards');
    await importIt();
    const keep = await find<HTMLInputElement>('input[type="radio"][value="skip"]');
    expect(keep.checked).toBe(true);
    await click(await find('button', 'Import'));
    await eventually(() => expect(texts('[data-testid="bundle-skipped"]')).toEqual([expect.stringContaining('prices')]));
    expect(Object.values(await descriptions())).toEqual(['Mine']);
    await click(await find('button', 'Done'));

    await importIt();
    await click(await find('input[type="radio"][value="replace"]'));
    await click(await find('button', 'Import'));
    await eventually(() => expect(texts('[data-testid="bundle-imported"]')).toEqual([expect.stringContaining('prices')]));
    expect(Object.values(await descriptions())).toEqual(['Theirs']);
  });
});

describe('a bundle of a newer format', () => {
  it('names its format and edition, and offers no import', async () => {
    // A workspace in the repo layout, whose lock names the format after the newest the app reads
    const format = READ_FORMAT + 1;
    const newer = zipSync({
      'pyproject.toml': strToU8('[tool.bricks]\nname = "workspace"\n'),
      '.dagboard/lock.json': strToU8(JSON.stringify({ format, edition: 'single-user' })),
    });
    const { text } = await openApp('/dagboards');
    await restore();
    await pickFile('next.zip', newer);

    await eventually(() => expect(text()).toContain('This backup is newer than this app'));
    expect(text()).toContain(`next.zip has backup format ${format}, from single-user, which is newer`);
    expect(texts('.mantine-Modal-content button')).not.toContain('Import');
    expect(await store.list('mq.dagboard.Dagboard')).toEqual([]);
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
    const { router } = await openApp('/');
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
    const next = await openApp('/');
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
  // The theme's CSS variables, which hold the primary palette's colors
  const primary = () => [...document.querySelectorAll('style[data-mantine-styles]')].map((style) => style.textContent).join('').toLowerCase();

  it('go with its bundle into a new workspace, which shows them at once, and the AI key never does', async () => {
    const { backend } = await openApp('/');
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
    await exportWorkspace();
    const { bytes } = await downloaded();

    // Neither the bundle, nor any file in it, holds the key
    expect(contains(bytes, KEY)).toBe(false);
    for (const [path, file] of Object.entries(unzipSync(bytes))) {
      expect(contains(file, KEY), path).toBe(false);
    }
    expect(Object.keys(unzipSync(bytes)).filter((path) => path.startsWith('.dagboard/settings/'))).toEqual([
      '.dagboard/settings/appearance.json',
      '.dagboard/settings/user.json',
    ]);

    newWorkspace();
    await openApp('/dagboards');
    await eventually(() => expect(scheme()).toBe('light'));
    expect(primary()).not.toContain(PRIMARY);
    await restore();
    await pickFile('workspace.zip', bytes);
    await eventually(() => expect(texts('[data-testid="bundle-settings"]')).toEqual(['Settings and appearance']));
    await click(await find('button', 'Import'));
    await eventually(() =>
      expect(texts('[data-testid="bundle-imported"]')).toEqual([expect.stringContaining('Settings and appearance')]),
    );
    // Without a reload of the page
    await eventually(() => expect(scheme()).toBe('dark'));
    await eventually(() => expect(primary()).toContain(PRIMARY));

    // The new workspace holds no key either
    const settings = [...(await store.list('mq.settings.UserSettings')), ...(await store.list('mq.settings.Appearance'))];
    expect(settings).toHaveLength(2);
    expect(JSON.stringify(settings)).not.toContain(KEY);
  });
});

// @vitest-environment jsdom
// The request that the browser keep the workspace, in two long journeys on the samples' fixtures
// (gallery-fixtures.ts), each with two full saves of a new dagboard from the dagboard page: none
// when a sample opens, and one after the tab's first save, which Settings' Storage then shows; and
// one only, though the browser says no and the tab saves again. They take more than 5 s on a slow
// runner, so the slow suite runs them; gallery.test.tsx has the samples' other tests.
import { eventually, openApp } from './app.tsx';
// The dagboard's page loads with the file's imports, rather than in the first test that opens a
// dagboard, whose time would then hold the page's load too
import '@microquant/app-shell/routes/DagboardRoute.tsx';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { descriptions, keptButtons, landsOn, openStorageSettings, row, saveNew, storage, withStorage } from './gallery-fixtures.ts';

// jsdom's page has its own Uint8Array, and fflate, which zips bundles, tells a file's bytes from a
// folder by instanceof, so the page gets Node's, as in bundles.slow.test.tsx
vi.hoisted(() => {
  globalThis.Uint8Array = Object.getPrototypeOf(new TextEncoder().encode('')).constructor;
});

describe('the request to keep the workspace', () => {
  withStorage();

  it("isn't made when a sample opens from the gallery, and is after the tab's first save", async () => {
    const { router } = await openApp('/samples/prices');
    await landsOn(router, '/dagboards/Prices');
    await eventually(() => expect(document.body.textContent).toContain('Upper case'));
    expect(storage.asked).toEqual([]);

    await saveNew(router, 'Mine');
    expect(Object.keys(await descriptions())).toEqual(['Mine', 'Prices']);
    await eventually(() => expect(storage.asked).toEqual(['persist']));

    // Settings' Storage says the browser keeps it now
    await openStorageSettings();
    await eventually(() => expect(row('storage-persisted')).toBe('The browser keeps its copy when storage is low.'));
    expect(document.querySelector<HTMLInputElement>('[data-testid="storage-choice"]')?.value).toBe('This browser');
  });

  it('reaches the window once per tab, though the browser says no', async () => {
    storage.grants = false;
    const { router } = await openApp('/~');

    await saveNew(router, 'Mine');
    await eventually(() => expect(storage.asked).toEqual(['persist']));
    await saveNew(router, 'Other');
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));

    expect(storage.asked).toEqual(['persist']);
    await openStorageSettings();
    await eventually(() => expect(keptButtons()).toContain('Ask the browser'));
  });
});

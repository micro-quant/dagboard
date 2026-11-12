// @vitest-environment jsdom
// The assistant as the right sidebar: beside the home, the list, a dagboard and a brick,
// where Ctrl/⌘+I and the top bar's robot open and close it, and it stays open from page to page. It
// knows the dagboard or the brick it's beside, which a question is about. Appearance is in
// Settings, so the sidebar holds only the assistant.
import { act } from 'react';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { useAssistantPageStore } from '@microquant/ui-core/core/ai-assistant/store/useAssistantPageStore.ts';
import { drawerShown, useRightDrawer } from '@microquant/ui-core/core/layouts/main-layout/drawers/drawer-store.ts';
import { describe, expect, it } from 'vitest';
import { click, closeApp, eventually, find, openApp } from './app.tsx';
// The dagboard's page loads with the file's imports, rather than in the first test that opens a
// dagboard, whose time would then hold the page's load too
import '@microquant/app-shell/routes/DagboardRoute.tsx';

const DAGBOARD = settingsAndLayouts as unknown as DagboardJson;
const PRICES = { org: '_root', bucket: '_private', id: 'prices' };

// On this wide screen
const shown = () => drawerShown(useRightDrawer.getState(), true);
const panel = () => document.querySelector('[data-testid="main-aside"]');

/** Presses Ctrl+I, as ⌘ + I on a Mac. */
async function toggleKey() {
  await act(async () => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', code: 'KeyI', ctrlKey: true, bubbles: true }));
  });
}

async function savePrices() {
  const { backend } = await openApp('/');
  await backend.dagboardRepository.put(PRICES, DAGBOARD, { singleValue: { description: 'Prices' } });
  closeApp();
}

describe("the assistant's sidebar", () => {
  it('opens and closes with Ctrl/⌘+I on the home, and holds only the assistant', async () => {
    await openApp('/');
    await find('[data-testid="sidebar"]');
    expect(shown()).toBe(false);

    await toggleKey();
    expect(shown()).toBe(true);
    await eventually(() => expect(panel()?.textContent).toContain('Assistant'));
    expect(document.querySelector('[data-drawer="right"] [data-testid="drawer-resizer"]')).not.toBeNull();

    await toggleKey();
    expect(shown()).toBe(false);
  });

  it("stays open from a dagboard to the list, knows the dagboard while beside it, and the toolbar's robot closes it", async () => {
    await savePrices();
    const { router } = await openApp('/dagboards/prices?layout=xl');
    await click(await find('[data-tour="dagboard-toolbar"] [aria-label="Open AI assistant"]'));
    expect(shown()).toBe(true);
    expect(useAssistantPageStore.getState().page).toEqual({ kind: 'dagboard', path: '_private/prices', title: 'prices' });

    // The same tab moves to the list, as a link in it does
    await act(async () => router.history.push('/dagboards'));
    await find('[data-testid="sidebar"]');
    expect(shown()).toBe(true);
    await eventually(() => expect(useAssistantPageStore.getState().page).toBeUndefined());

    await act(async () => router.history.push('/dagboards/prices?layout=xl'));
    await click(await find('[data-tour="dagboard-toolbar"] [aria-label="Open AI assistant"]'));
    expect(shown()).toBe(false);
  });
});


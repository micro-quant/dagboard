// @vitest-environment jsdom
// The page an AI app's call opens, such as the dagboard it saved: the assistant's sidebar, which the
// device keeps open from an earlier visit, doesn't come up with it from a page that kept it away,
// as the home does, until the user opens it; one that was showing stays.
import { drawerShown, useRightDrawer } from '@microquant/ui-core/core/layouts/main-layout/drawers/drawer-store.ts';
import { afterEach, expect, it, vi } from 'vitest';
import { openForAiApp } from '../src/local-ai/started.ts';

const shown = () => drawerShown(useRightDrawer.getState(), true);

afterEach(() => {
  useRightDrawer.setState({ state: 'closed', offered: true, hidden: false, sheet: false });
  localStorage.clear();
});

it('opens the page without the assistant that the page before kept away, until the user opens it', () => {
  // Left open on the device, on the home, which doesn't offer it
  useRightDrawer.setState({ state: 'open', offered: false, hidden: false });
  const push = vi.fn(() => {
    // The dagboard's page offers it, as the sidebar's layout does on each page
    useRightDrawer.setState({ offered: true });
  });
  openForAiApp(push, '/dagboard/local/private/prices');
  expect(push).toHaveBeenCalledWith('/dagboard/local/private/prices');
  expect(shown()).toBe(false);
  // The user's choice stays for the next load
  expect(useRightDrawer.getState().state).toBe('open');

  useRightDrawer.getState().open();
  expect(shown()).toBe(true);
});

it('keeps the assistant beside the page where it was showing', () => {
  useRightDrawer.setState({ state: 'open', offered: true, hidden: false });
  const push = vi.fn();
  openForAiApp(push, '/dagboard/local/private/prices');
  expect(push).toHaveBeenCalledOnce();
  expect(shown()).toBe(true);
});

// @vitest-environment jsdom
// Saving or discarding the dagboard's changes from the keyboard: Save and Discard go with the
// changes, so the focus moves on to the toolbar's Edit rather than falling to the page.

// First, so its mock of Iconify comes before any module that imports Iconify
import {
  button,
  click,
  connect,
  handle,
  isDirty,
  openPage,
  showView,
  unsaved,
  waitForPage,
} from './DashboardPage.testing.tsx';
import { act } from 'react';
import { modals } from '@mantine/modals';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FakeStreamCall } from '../core/backend/fake-compute-stream.ts';
import useLayoutStore from '../core/hooks/useLayoutStore.ts';

const STORED = settingsAndLayouts as unknown as DagboardJson;

const tour = (id: string) =>
  document.querySelector<HTMLElement>(`[data-tour='${id}']`);
const modal = () =>
  document.querySelector<HTMLElement>('.mantine-Modal-content');

// Ends each run the page started since the last call
function endRuns(calls: FakeStreamCall[]) {
  for (const call of calls.slice(ended.get(calls) ?? 0)) {
    act(() => {
      call.send({ computationUuid: 'c-2' }, { results: { id: 2 } });
      call.end();
    });
  }
  ended.set(calls, calls.length);
}
const ended = new WeakMap<FakeStreamCall[], number>();

// An unsaved change: a wire drawn in the graph, while Edit is on
async function change() {
  await click(button('Edit'));
  await showView('Split');
  await waitForPage(() => expect(handle(5, 'source')).not.toBeNull());
  await connect(5, 3);
  await waitForPage(() => expect(isDirty()).toBe(true));
}

// A press from the keyboard: the control has the focus as it acts
async function press(element: HTMLElement) {
  act(() => element.focus());
  await click(element);
}

describe("the focus as the dagboard's changes are saved or discarded", () => {
  afterEach(() => {
    act(() => useLayoutStore.getState().setDashboardEditMode(undefined));
    act(() => modals.closeAll());
  });

  it('moves to Edit once Discard goes with the changes', async () => {
    await openPage();
    await change();

    await press(tour('dagboard-unsaved-discard')!);
    await waitForPage(() => expect(isDirty()).toBe(false));
    await waitForPage(() =>
      expect(document.activeElement).toBe(button('Edit'))
    );
  });

  it("moves to Edit once the Save dialog's Save has saved them", async () => {
    // A store that saves it
    const get = vi.fn().mockResolvedValue({ dagboard: STORED, version: 'v1' });
    const put = vi.fn().mockResolvedValue({ version: 'v2' });
    const { calls } = await openPage({ dagboardRepository: { get, put } });
    ended.set(calls, 1);
    await change();

    await press(
      unsaved()!.querySelector<HTMLElement>(
        "[data-tour='save-dashboard-button']"
      )!
    );
    await waitForPage(() =>
      expect(tour('save-dashboard-form-save-button')).not.toBeNull()
    );
    await press(tour('save-dashboard-form-save-button')!);
    // The dialog stays open until the save, which waits for the runs, ends
    await waitForPage(() => {
      endRuns(calls);
      expect(modal()).toBeNull();
    });
    expect(put).toHaveBeenCalledOnce();
    await waitForPage(() => expect(isDirty()).toBe(false));
    await waitForPage(() =>
      expect(document.activeElement).toBe(button('Edit'))
    );
  });
});

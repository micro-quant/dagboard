// @vitest-environment jsdom
// The view's watch of a live dagboard starts again when the edition says the dagboard's live
// sources changed, so a dagboard whose sources were just saved goes live without a reload.
import type { DagboardRef } from '@microquant/api-core';
import { getMockMMDashboardWrapper } from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/market-movers/getMockMMDashboardWrapper';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { fakeBackend } from '../../../../core/backend/fake-backend.ts';
import { fakeComputeStream } from '../../../../core/backend/fake-compute-stream.ts';
import { defaultWidgetRegistry } from '../../../widgets/widgetRegistry.ts';
import type { LiveResults } from '../utils/live-results.ts';
import { createDagboardStore, type DagboardStore } from './dagboard-store.ts';
import { useLiveResults } from './useLiveResults.ts';

const slots = vi.hoisted(() => ({
  liveResults: undefined as LiveResults | undefined,
}));
vi.mock('../../../../core/layouts/main-layout/ShellSlots.tsx', () => ({
  useShellSlotsIfAny: () => slots,
}));

const MM: DagboardRef = { org: 'acme', bucket: 'team', id: 'market-movers' };

function newStore(): DagboardStore {
  return createDagboardStore(
    getMockMMDashboardWrapper('Market Movers'),
    defaultWidgetRegistry,
    vi.fn(async () => undefined),
    true,
    false,
    [],
    vi.fn() as unknown as Parameters<typeof createDagboardStore>[6],
    fakeBackend({
      dagCompute: { computeStream: fakeComputeStream().computeStream },
    }).dagCompute
  );
}

function Watcher({ store }: { store: DagboardStore }) {
  useLiveResults(store, MM, undefined, true);
  return null;
}

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  slots.liveResults = undefined;
});

describe("the view's watch of a live dagboard", () => {
  test('starts again when the edition says its live sources changed', async () => {
    // The dagboard has no sources until the edition saves one
    let nodes: number[] = [];
    let announce: (() => void) | undefined;
    const unsubscribe = vi.fn();
    const watched = vi.fn();
    slots.liveResults = {
      liveNodes: vi.fn(async () => nodes),
      watch: (_dagboard, _request, signal) => {
        watched();
        return {
          updates: (async function* () {
            yield { state: 'live' as const };
            await new Promise<void>((resolve) =>
              signal.addEventListener('abort', () => resolve())
            );
          })(),
          setInputs: vi.fn(async () => undefined),
        };
      },
      onSourcesChange: (dagboard, onChange) => {
        expect(dagboard).toEqual(MM);
        announce = onChange;
        return unsubscribe;
      },
    };
    const store = newStore();
    const host = document.createElement('div');
    root = createRoot(host);
    await act(async () => root!.render(<Watcher store={store} />));
    await vi.waitFor(() =>
      expect(slots.liveResults!.liveNodes).toHaveBeenCalledTimes(1)
    );
    expect(watched).not.toHaveBeenCalled();
    expect(store.getState().live).toBeNull();

    nodes = [1];
    await act(async () => announce!());
    await vi.waitFor(() => expect(watched).toHaveBeenCalledTimes(1));
    await vi.waitFor(() =>
      expect(store.getState().live).toEqual({ state: 'live', nodes: [1] })
    );

    act(() => root!.unmount());
    root = undefined;
    expect(unsubscribe).toHaveBeenCalled();
  });

  test('works for an edition that never says its sources changed', async () => {
    slots.liveResults = {
      liveNodes: vi.fn(async () => []),
      watch: () => {
        throw new Error('not live');
      },
    };
    const store = newStore();
    root = createRoot(document.createElement('div'));
    await act(async () => root!.render(<Watcher store={store} />));
    await vi.waitFor(() =>
      expect(slots.liveResults!.liveNodes).toHaveBeenCalledTimes(1)
    );
    expect(store.getState().live).toBeNull();
  });
});

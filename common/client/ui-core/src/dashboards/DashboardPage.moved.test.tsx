// @vitest-environment jsdom
// A dagboard moved to the source whose bricks it uses is gone from where it was: the page keeps
// nothing of it there, so a page opened there again, as with Back, reads that it isn't there
// rather than showing it, and a save there doesn't bring it back.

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
import { Code, type DagboardRef } from '@microquant/api-core';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import {
  CROSS_SOURCE,
  SOURCES_ERROR_DOMAIN,
  type Source,
} from '@microquant/contracts/sources';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FakeStreamCall } from '../core/backend/fake-compute-stream.ts';
import useLayoutStore from '../core/hooks/useLayoutStore.ts';

const STORED = settingsAndLayouts as unknown as DagboardJson;

const WORKSPACE: Source = {
  namespace: 'workspace',
  kind: 'browser',
  title: 'Workspace',
  access: 'read-write',
  library: 'workspace',
  published: false,
  status: { writable: true },
};
const RATES: Source = {
  namespace: 'rates',
  kind: 'folder',
  title: 'Rates',
  access: 'read-write',
  library: 'rates',
  published: false,
  location: 'Rates',
  status: { writable: true },
};

// The backend's refusal of a save whose dagboard uses the Rates source's brick
const crossSource = () =>
  new Response(
    JSON.stringify({
      code: Code.FAILED_PRECONDITION,
      message: '"prices" uses a brick from another source',
      details: [
        {
          '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
          reason: CROSS_SOURCE,
          domain: SOURCES_ERROR_DOMAIN,
          metadata: { source: 'workspace', bricks: 'rates/fx.convert' },
        },
      ],
    }),
    { status: 400 }
  );

const notFound = () =>
  new Response('{"code":5,"message":"not found"}', { status: 404 });

const tour = (id: string) =>
  document.querySelector<HTMLElement>(`[data-tour='${id}']`);
const moveButton = () =>
  document.querySelector<HTMLElement>("[data-testid='cross-source-move']");

// Ends each run the page started since the last call, as openPage ends the first, with node 2
// picking the subdagboard
function endRuns(calls: FakeStreamCall[]) {
  for (const call of calls.slice(ended.get(calls) ?? 1)) {
    act(() => {
      call.send({ computationUuid: 'c-2' }, { results: { id: 2 } });
      call.end();
    });
  }
  ended.set(calls, calls.length);
}
const ended = new WeakMap<FakeStreamCall[], number>();

describe('a dagboard moved out of the workspace', () => {
  afterEach(() => {
    act(() => useLayoutStore.getState().setDashboardEditMode(undefined));
    act(() => modals.closeAll());
  });

  it('leaves nothing of it cached where it was', async () => {
    // The workspace has the dagboard until the move deletes it, and Rates none with its name
    let deleted = false;
    const get = vi.fn(async ({ bucket }: DagboardRef) => {
      if (bucket !== 'mine' || deleted) {
        throw notFound();
      }
      return { dagboard: STORED };
    });
    const put = vi
      .fn(async () => undefined)
      .mockRejectedValueOnce(crossSource());
    const del = vi.fn(async () => {
      deleted = true;
    });
    const { calls, queryClient } = await openPage({
      dagboardRepository: { get, put, delete: del },
      workspaceSources: {
        list: async () => ({ sources: [WORKSPACE, RATES], kinds: ['folder'] }),
      },
    });
    const at = (kind: string) => [kind, 'local', 'mine', 'prices'];
    // What the backend keeps beside it, as the page read it there
    for (const kind of ['library-note', 'needed-libraries']) {
      expect(queryClient.getQueryState(at(kind))).toBeDefined();
    }
    expect(queryClient.getQueryData(at('dashboard'))).toBeDefined();

    await click(button('Edit'));
    await showView('Split');
    await waitForPage(() => expect(handle(5, 'source')).not.toBeNull());
    await connect(5, 3);
    await waitForPage(() => expect(isDirty()).toBe(true));
    await click(
      unsaved()!.querySelector("[data-tour='save-dashboard-button']")!
    );
    await waitForPage(() =>
      expect(tour('save-dashboard-form-save-button')).not.toBeNull()
    );
    await click(tour('save-dashboard-form-save-button')!);
    await waitForPage(() => {
      endRuns(calls);
      expect(moveButton()).not.toBeNull();
    });
    await click(moveButton()!);
    await waitForPage(() => {
      endRuns(calls);
      expect(del).toHaveBeenCalledWith({
        org: 'local',
        bucket: 'mine',
        id: 'prices',
      });
    });

    // The dagboard isn't kept where it was, nor what was kept beside it
    await waitForPage(() => {
      for (const kind of [
        'dashboard',
        'dashboard-snapshot',
        'library-note',
        'needed-libraries',
      ]) {
        expect(queryClient.getQueryData(at(kind))).toBeUndefined();
      }
      expect(
        queryClient.getQueryData(['dagboard-source', 'prices'])
      ).toBeUndefined();
    });
  });
});

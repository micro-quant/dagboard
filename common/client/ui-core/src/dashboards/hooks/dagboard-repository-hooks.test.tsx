// @vitest-environment jsdom
// jsdom provides the browser globals that React reads.
import { act } from 'react';
import {
  Code,
  errorResponse,
  type DagboardRepository,
  type NamedObjectMetadataJson,
  type SearchMetadataJson,
} from '@microquant/api-core';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import type { UserSettingsJson } from '@microquant/contracts/shared/settings';
import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendProvider } from '../../core/backend/BackendProvider.tsx';
import {
  fakeBackend,
  type FakePorts,
} from '../../core/backend/fake-backend.ts';
import type { Scope } from '../../core/tenant/scope.ts';
import { TenantProvider } from '../../core/tenant/TenantProvider.tsx';
import { queryClient } from '../../core/utils/queryClient.tsx';
import type { UserSettings } from '../../core/types/UserSettings.ts';
import { storedLayoutKey } from '../graph/layout-storage.ts';
import useAllDashboardSearchMetadata from './useAllDashboardSearchMetadata.ts';
import {
  DagboardNotFoundError,
  dashboardQueryOptions,
  retryDagboardRead,
  useDashboard,
} from './useDashboard.ts';
import useDashboardDeleter from './useDashboardDeleter.ts';
import useDashboardSaver, {
  DagboardChangedElsewhere,
} from './useDashboardSaver.ts';
import { useDashboardSnapshot } from './useDashboardSnapshot.ts';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const REF = { org: 'acme', bucket: 'shared', id: 'prices' };
// The scope the hooks run under, whose own bucket isn't REF's
const SCOPE: Scope = {
  org: 'acme',
  rootOrg: 'acme',
  privateBucket: 'mine',
  // unused here
  links: {} as Scope['links'],
};
const DASHBOARD_KEY = ['dashboard', 'acme', 'shared', 'prices'];
const SEARCH_DATA_KEY = ['dashboard-search-data', 'acme'];
const SNAPSHOT_KEY = ['dashboard-snapshot', 'acme', 'shared', 'prices'];

const dagboard: DagboardJson = { dag: { arcs: [], nodes: {} } };
const searchMetadata: SearchMetadataJson = {
  singleValue: { description: 'Prices', icon: 'tabler:chart-line' },
  multiValue: { tags: { items: ['markets'] } },
};

let root: Root;

beforeEach(() => {
  root = createRoot(document.createElement('div'));
});

afterEach(() => {
  act(() => root.unmount());
  // The hooks update studio's own query client, which the tests share
  queryClient.clear();
  vi.restoreAllMocks();
});

/**
 * Renders the hook under a backend whose `DagboardRepository` has the methods given, and the other
 * ports given, with studio's query client, in SCOPE, and returns its latest result.
 */
function renderHook<T>(
  hook: () => T,
  dagboardRepository: Partial<DagboardRepository>,
  ports: FakePorts = {}
) {
  const result = { current: undefined as T };
  function Probe() {
    result.current = hook();
    return null;
  }
  act(() =>
    root.render(
      <BackendProvider backend={fakeBackend({ ...ports, dagboardRepository })}>
        <QueryClientProvider client={queryClient}>
          <TenantProvider scope={SCOPE}>
            <Probe />
          </TenantProvider>
        </QueryClientProvider>
      </BackendProvider>
    )
  );
  return result;
}

/** Lets the queries settle until the check passes. */
function settle(check: () => void) {
  return vi.waitFor(async () => {
    await act(() => new Promise((resolve) => setTimeout(resolve)));
    check();
  });
}

describe('useDashboard', () => {
  it('gets the dagboard, and holds it as the gateway did', async () => {
    const get = vi.fn().mockResolvedValue({ dagboard, searchMetadata });

    const result = renderHook(() => useDashboard(REF.org, REF.bucket, REF.id), {
      get,
    });

    await settle(() => expect(result.current.isSuccess).toBe(true));
    expect(get.mock.calls).toEqual([[REF]]);
    expect(result.current.data).toEqual({
      dashboard: dagboard,
      searchMetadata,
    });
    expect(queryClient.getQueryData(DASHBOARD_KEY)).toEqual({
      dashboard: dagboard,
      searchMetadata,
    });
  });

  it('fails with DagboardNotFoundError when the repository has no dagboard', async () => {
    const get = vi.fn().mockResolvedValue({ dagboard: null });
    const repository = fakeBackend({
      dagboardRepository: { get },
    }).dagboardRepository;

    const read = new QueryClient().fetchQuery(
      dashboardQueryOptions(repository, REF.org, REF.bucket, REF.id)
    );
    await expect(read).rejects.toBeInstanceOf(DagboardNotFoundError);
    await expect(read).rejects.toThrow('Dagboard not found');
  });

  it.each([
    [
      'a NOT_FOUND status',
      errorResponse({
        code: Code.NOT_FOUND,
        message: 'no such object',
        details: [],
      }),
    ],
    ['a 404 answer without a status', new Response(null, { status: 404 })],
  ])(
    'fails with DagboardNotFoundError, keeping the rejection as its cause, for %s',
    async (_, response) => {
      const get = vi.fn().mockRejectedValue(response);
      const repository = fakeBackend({
        dagboardRepository: { get },
      }).dagboardRepository;

      const read = new QueryClient().fetchQuery(
        dashboardQueryOptions(repository, REF.org, REF.bucket, REF.id)
      );
      await expect(read).rejects.toBeInstanceOf(DagboardNotFoundError);
      await expect(read).rejects.toHaveProperty('cause', response);
    }
  );

  it('rejects as the repository does for any other failure', async () => {
    const response = errorResponse({
      code: Code.UNAVAILABLE,
      message: 'down',
      details: [],
    });
    const get = vi.fn().mockRejectedValue(response);
    const repository = fakeBackend({
      dagboardRepository: { get },
    }).dagboardRepository;

    await expect(
      new QueryClient().fetchQuery(
        dashboardQueryOptions(repository, REF.org, REF.bucket, REF.id)
      )
    ).rejects.toBe(response);
  });

  it("shows a dagboard that isn't there as an error at once, reading it once", async () => {
    const get = vi
      .fn()
      .mockRejectedValue(
        errorResponse({ code: Code.NOT_FOUND, message: '', details: [] })
      );

    const result = renderHook(() => useDashboard(REF.org, REF.bucket, REF.id), {
      get,
    });

    await settle(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(DagboardNotFoundError);
    expect(get).toHaveBeenCalledOnce();
  });

  it('tries a read that failed for another reason again, up to 3 times', () => {
    const unavailable = new Error('Failed to fetch');
    expect(
      [0, 1, 2, 3].map((count) => retryDagboardRead(count, unavailable))
    ).toEqual([true, true, true, false]);
    expect(retryDagboardRead(0, new DagboardNotFoundError())).toBe(false);
  });
});

describe('useDashboardSnapshot', () => {
  const snapshot = { results: [{ id: 2, results: { items: [] } }] };

  it("reads the dagboard's snapshot from the backend's Snapshots", async () => {
    const get = vi.fn().mockResolvedValue(snapshot);
    const result = renderHook(
      () => useDashboardSnapshot(REF.org, REF.bucket, REF.id),
      {},
      { snapshots: { get } }
    );

    await settle(() => expect(result.current.isSuccess).toBe(true));
    expect(get.mock.calls).toEqual([[REF]]);
    expect(result.current.data).toEqual(snapshot);
    expect(queryClient.getQueryData(SNAPSHOT_KEY)).toEqual(snapshot);
  });

  it('counts a read that fails as no snapshot', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const get = vi.fn().mockRejectedValue(new Response(null, { status: 503 }));
    const result = renderHook(
      () => useDashboardSnapshot(REF.org, REF.bucket, REF.id),
      {},
      { snapshots: { get } }
    );

    await settle(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('reads nothing without the port, or for a new dagboard', async () => {
    const get = vi.fn().mockResolvedValue(snapshot);
    const withoutPort = renderHook(
      () => useDashboardSnapshot(REF.org, REF.bucket, REF.id),
      {}
    );
    expect(withoutPort.current.isLoading).toBe(false);
    const newDagboard = renderHook(
      () => useDashboardSnapshot(REF.org, REF.bucket, NEW_PAGE_ID),
      {},
      { snapshots: { get } }
    );
    expect(newDagboard.current.isLoading).toBe(false);

    await act(() => new Promise((resolve) => setTimeout(resolve)));
    expect(withoutPort.current.data).toBeUndefined();
    expect(newDagboard.current.data).toBeUndefined();
    expect(get).not.toHaveBeenCalled();
  });
});

describe('useDashboardSaver', () => {
  const saved: DagboardJson = {
    ...dagboard,
    settings: { customCss: 'h1 {}' },
  };
  const savedSearchMetadata: SearchMetadataJson = {
    ...searchMetadata,
    singleValue: { description: 'Saved', icon: '' },
  };
  const save = {
    org: REF.org,
    bucket: REF.bucket,
    dashboardId: REF.id,
    dashboard: saved,
    searchMetadata: savedSearchMetadata,
  };

  beforeEach(() => {
    queryClient.setQueryData(DASHBOARD_KEY, {
      dashboard: dagboard,
      searchMetadata,
    });
    queryClient.setQueryData(SEARCH_DATA_KEY, []);
    queryClient.setQueryData(SNAPSHOT_KEY, { results: [] });
  });

  it('puts the dagboard, then caches it with no snapshot, as the version saved here, and drops the listing', async () => {
    const put = vi.fn().mockResolvedValue({ version: 'v2' });
    const result = renderHook(() => useDashboardSaver(), { put });

    await act(async () => {
      await expect(result.current.mutateAsync(save)).resolves.toBe('v2');
    });

    expect(put.mock.calls).toEqual([[REF, saved, savedSearchMetadata]]);
    expect(queryClient.getQueryData(DASHBOARD_KEY)).toEqual({
      dashboard: saved,
      searchMetadata: savedSearchMetadata,
      version: 'v2',
      savedHere: true,
    });
    // the backend deleted the snapshot
    expect(queryClient.getQueryData(SNAPSHOT_KEY)).toBeNull();
    expect(queryClient.getQueryData(SEARCH_DATA_KEY)).toBeUndefined();
  });

  it('saves over the version the edits are based on, once it reads that the stored one is still it', async () => {
    const get = vi
      .fn()
      .mockResolvedValue({ dagboard, searchMetadata, version: 'v1' });
    const put = vi.fn().mockResolvedValue({ version: 'v2' });
    const result = renderHook(() => useDashboardSaver(), { get, put });

    await act(async () => {
      await expect(
        result.current.mutateAsync({ ...save, parentVersion: 'v1' })
      ).resolves.toBe('v2');
    });
    expect(get.mock.calls).toEqual([[REF]]);
    expect(put).toHaveBeenCalledOnce();
  });

  it('refuses to save over a stored dagboard that changed elsewhere, and caches the stored one', async () => {
    const elsewhere: DagboardJson = {
      ...dagboard,
      settings: { customCss: '' },
    };
    const get = vi.fn().mockResolvedValue({
      dagboard: elsewhere,
      searchMetadata,
      version: 'v3',
    });
    const put = vi.fn();
    const result = renderHook(() => useDashboardSaver(), { get, put });

    await act(async () => {
      await expect(
        result.current.mutateAsync({ ...save, parentVersion: 'v1' })
      ).rejects.toBeInstanceOf(DagboardChangedElsewhere);
    });
    expect(put).not.toHaveBeenCalled();
    // The page shows the banner from it
    expect(queryClient.getQueryData(DASHBOARD_KEY)).toEqual({
      dashboard: elsewhere,
      searchMetadata,
      version: 'v3',
    });
    expect(queryClient.getQueryData(SNAPSHOT_KEY)).toEqual({ results: [] });
  });

  it("saves at once without a version, and when the stored dagboard can't be read", async () => {
    const get = vi.fn().mockRejectedValue(new Response(null, { status: 404 }));
    const put = vi.fn().mockResolvedValue(undefined);
    const result = renderHook(() => useDashboardSaver(), { get, put });

    await act(async () => {
      await result.current.mutateAsync(save);
      await result.current.mutateAsync({ ...save, parentVersion: 'v1' });
    });
    expect(get).toHaveBeenCalledOnce();
    expect(put).toHaveBeenCalledTimes(2);
  });

  it('rejects as the repository does, and leaves the cache', async () => {
    // useSaveDashboard tells the user from this rejection
    const response = new Response(null, { status: 403 });
    const put = vi.fn().mockRejectedValue(response);
    const result = renderHook(() => useDashboardSaver(), { put });

    await act(async () => {
      await expect(result.current.mutateAsync(save)).rejects.toBe(response);
    });

    expect(queryClient.getQueryData(DASHBOARD_KEY)).toEqual({
      dashboard: dagboard,
      searchMetadata,
    });
    expect(queryClient.getQueryData(SEARCH_DATA_KEY)).toEqual([]);
    expect(queryClient.getQueryData(SNAPSHOT_KEY)).toEqual({ results: [] });
  });
});

describe('useDashboardDeleter', () => {
  it('deletes the dagboard, then drops it, its snapshot and the listing', async () => {
    queryClient.setQueryData(DASHBOARD_KEY, {
      dashboard: dagboard,
      searchMetadata,
    });
    queryClient.setQueryData(SEARCH_DATA_KEY, []);
    queryClient.setQueryData(SNAPSHOT_KEY, { results: [] });
    const del = vi.fn().mockResolvedValue(undefined);
    const result = renderHook(() => useDashboardDeleter(), { delete: del });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          org: REF.org,
          bucket: REF.bucket,
          dashboardId: REF.id,
        })
      ).resolves.toBeUndefined();
    });

    expect(del.mock.calls).toEqual([[REF]]);
    expect(queryClient.getQueryData(SEARCH_DATA_KEY)).toBeUndefined();
    expect(queryClient.getQueryData(DASHBOARD_KEY)).toBeUndefined();
    expect(queryClient.getQueryData(SNAPSHOT_KEY)).toBeUndefined();
  });

  it('drops what was kept beside it, and where a workspace dagboard came from, so one saved later under its name reads its own', async () => {
    const beside = ['dashboard-preview', 'library-note', 'needed-libraries'];
    const own = { ...REF, bucket: SCOPE.privateBucket };
    for (const ref of [REF, own]) {
      for (const kind of beside) {
        queryClient.setQueryData([kind, ref.org, ref.bucket, ref.id], 'kept');
      }
    }
    queryClient.setQueryData(['dagboard-source', REF.id], { changed: ['x'] });
    const result = renderHook(() => useDashboardDeleter(), {
      delete: vi.fn().mockResolvedValue(undefined),
    });
    const remove = (ref: typeof REF) =>
      act(async () => {
        await result.current.mutateAsync({
          org: ref.org,
          bucket: ref.bucket,
          dashboardId: ref.id,
        });
      });

    // A source's dagboard of the same name leaves the workspace one's source
    await remove(REF);
    for (const kind of beside) {
      expect(
        queryClient.getQueryData([kind, REF.org, REF.bucket, REF.id])
      ).toBeUndefined();
      expect(
        queryClient.getQueryData([kind, own.org, own.bucket, own.id])
      ).toBe('kept');
    }
    expect(queryClient.getQueryData(['dagboard-source', REF.id])).toBeDefined();

    await remove(own);
    for (const kind of beside) {
      expect(
        queryClient.getQueryData([kind, own.org, own.bucket, own.id])
      ).toBeUndefined();
    }
    expect(
      queryClient.getQueryData(['dagboard-source', REF.id])
    ).toBeUndefined();
  });

  it("forgets the dagboard's graph layout, and only its own", async () => {
    const layout = JSON.stringify({ 1: { position: { x: 5000, y: 5000 } } });
    const other = { ...REF, bucket: 'mine' };
    localStorage.setItem(storedLayoutKey(REF), layout);
    localStorage.setItem(storedLayoutKey(other), layout);
    const result = renderHook(() => useDashboardDeleter(), {
      delete: vi.fn().mockResolvedValue(undefined),
    });

    await act(async () => {
      await result.current.mutateAsync({
        org: REF.org,
        bucket: REF.bucket,
        dashboardId: REF.id,
      });
    });

    expect(localStorage.getItem(storedLayoutKey(REF))).toBeNull();
    expect(localStorage.getItem(storedLayoutKey(other))).toBe(layout);
    localStorage.clear();
  });

  it("stops keeping a workspace dagboard's results, so the next dagboard with its name keeps none, and leaves them for a source's dagboard", async () => {
    let stored: UserSettingsJson = {
      siteAppearance: { styles: { committedResults: ['rates', 'prices'] } },
    };
    const saveUserSettings = vi.fn(
      async (_org: string, _bucket: string, settings: UserSettingsJson) => {
        stored = settings;
      }
    );
    const result = renderHook(
      () => useDashboardDeleter(),
      { delete: vi.fn().mockResolvedValue(undefined) },
      {
        settingsRepository: {
          getUserSettings: async () => stored,
          saveUserSettings,
        },
      }
    );
    const kept = () =>
      queryClient.getQueryData<UserSettings>(['user-settings'])
        ?.committedResults;
    await settle(() => expect(kept()).toEqual(['rates', 'prices']));

    // A source's dagboard with the name of one of the workspace's
    await act(async () => {
      await result.current.mutateAsync({
        org: REF.org,
        bucket: REF.bucket,
        dashboardId: 'rates',
      });
    });
    await act(async () => {
      await result.current.mutateAsync({
        org: REF.org,
        bucket: SCOPE.privateBucket,
        dashboardId: 'prices',
      });
    });

    await settle(() => expect(kept()).toEqual(['rates']));
    expect(saveUserSettings).toHaveBeenCalledTimes(1);
    expect(stored.siteAppearance?.styles).toMatchObject({
      committedResults: ['rates'],
    });
  });
});

describe('useAllDashboardSearchMetadata', () => {
  it('lists the summaries as search data, skipping incomplete ones', async () => {
    const summary: NamedObjectMetadataJson = {
      org: 'acme',
      bucket: 'shared',
      name: 'prices',
      value: { searchMetadata, mtimeUtc: '2026-10-18T10:00:00Z' },
    };
    const listSummaries = vi.fn().mockResolvedValue([
      summary,
      // no modification time
      { ...summary, name: 'draft', value: { searchMetadata } },
    ]);

    const result = renderHook(() => useAllDashboardSearchMetadata('acme'), {
      listSummaries,
    });

    await settle(() => expect(result.current.isSuccess).toBe(true));
    expect(listSummaries.mock.calls).toEqual([['acme']]);
    expect(result.current.data).toEqual([
      {
        org: 'acme',
        bucket: 'shared',
        dashboardId: 'prices',
        description: 'Prices',
        tags: ['markets'],
        icon: 'tabler:chart-line',
        lastUpdated: '2026-10-18T10:00:00Z',
      },
    ]);
  });
});

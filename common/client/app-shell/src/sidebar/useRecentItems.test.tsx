// @vitest-environment jsdom
// jsdom provides the browser globals that React and the user settings read.
import { act } from 'react';
import type { SettingsRepository } from '@microquant/api-core';
import { PRIVATE_BUCKET, ROOT_ORG } from '@microquant/contracts/names';
import type { UserSettingsJson } from '@microquant/contracts/shared/settings';
import type { ListSourcesResponse, Source } from '@microquant/contracts/sources';
import { BackendProvider } from '@microquant/ui-core/core/backend/BackendProvider.tsx';
import { fakeBackend, type FakePorts } from '@microquant/ui-core/core/backend/fake-backend.ts';
import type { Scope } from '@microquant/ui-core/core/tenant/scope.ts';
import { TenantProvider } from '@microquant/ui-core/core/tenant/TenantProvider.tsx';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetRecent, readRecent, RECENT_KEY, recentKey, recordOpened } from './recent.ts';
import { useBricks, useDagboards, type Listed } from './useRecentItems.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const links = {
  storedDashboard: (org: string, bucket: string, id: string) => `/${org}/${bucket}/${id}`,
  function: ({ name }: { name: string }) => `/bricks/${name}`,
} as unknown as Scope['links'];

let root: Root;

beforeEach(() => {
  localStorage.clear();
  window.matchMedia = vi.fn((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
  root = createRoot(document.createElement('div'));
});

afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
});

/** Settings kept as they're saved, so each save reads the one before it, with the favorites given. */
function storedIn(favourites: string[], favoriteBricks: string[]) {
  let stored: UserSettingsJson = { favourites, siteAppearance: { styles: { favoriteBricks } } };
  const repository = {
    getUserSettings: vi.fn(async () => stored),
    saveUserSettings: vi.fn(async (_org: string, _bucket: string, settings: UserSettingsJson) => {
      stored = settings;
    }),
  } satisfies Partial<SettingsRepository>;
  return {
    repository,
    dagboards: () => stored.favourites,
    bricks: () => (stored.siteAppearance?.styles as { favoriteBricks?: string[] } | undefined)?.favoriteBricks ?? [],
  };
}

/** A dagboard as the list's summaries have it. */
const summary = (org: string, bucket: string, name: string) => ({
  org,
  bucket,
  name,
  value: { searchMetadata: { singleValue: { description: name } }, mtimeUtc: '2026-11-01T12:00:00Z' },
});

/** The favorites of useDagboards and useBricks, under a backend with these ports, in `scope`. */
function renderFavorites(scope: Scope, ports: FakePorts) {
  const result: { dagboards?: Listed; bricks?: Listed } = {};
  function Probe() {
    result.dagboards = useDagboards();
    result.bricks = useBricks();
    return null;
  }
  act(() =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <TenantProvider scope={scope}>
          <BackendProvider backend={fakeBackend(ports)}>
            <Probe />
          </BackendProvider>
        </TenantProvider>
      </QueryClientProvider>,
    ),
  );
  return result;
}

/** Lets the fakes answer and React render, until the check passes. */
const settle = (check: () => void) =>
  vi.waitFor(async () => {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    check();
  });

const labels = (listed: Listed | undefined) => listed?.favorites?.map((item) => item.label);

describe("the favorites' check, in a sub-org, whose lists hold its own and the private bucket's", () => {
  const SUB_ORG: Scope = { org: 'beta', rootOrg: 'acme', privateBucket: 'home', listing: 'beta', links };

  it("drops the stars of the deleted ones there, and keeps another org's, which the lists don't hold", async () => {
    const settings = storedIn(
      ['dashboard:acme.shared.Prices', 'dashboard:beta.shared.Rates', 'dashboard:beta.shared.Gone', 'dashboard:acme.home.Lost'],
      ['acme.shared/upper', 'beta.shared/fx', 'beta.shared/gone', 'home/lost'],
    );
    const listed = renderFavorites(SUB_ORG, {
      settingsRepository: settings.repository,
      dagboardRepository: { listSummaries: async () => [summary('beta', 'shared', 'Rates'), summary('acme', 'home', 'Mine')] },
      functionCatalog: { list: async () => ({ items: { 'beta.shared/fx': {}, 'home/double': {} } }) },
    });

    await settle(() => expect(settings.dagboards()).toEqual(['dashboard:acme.shared.Prices', 'dashboard:beta.shared.Rates']));
    await settle(() => expect(settings.bricks()).toEqual(['acme.shared/upper', 'beta.shared/fx']));
    expect(labels(listed.dagboards)).toEqual(['Rates']);
    expect(labels(listed.bricks)).toEqual(['fx']);
  });
});

describe("the favorites' check, with sources", () => {
  const ONE_ORG: Scope = { org: ROOT_ORG, rootOrg: ROOT_ORG, privateBucket: PRIVATE_BUCKET, links };

  const source = (namespace: string, error?: string): Source => ({
    namespace,
    kind: namespace === 'workspace' ? 'browser' : 'cloud',
    title: namespace,
    access: 'read-write',
    library: namespace,
    published: false,
    status: { writable: error === undefined, ...(error !== undefined && { error }) },
  });
  const SOURCES: ListSourcesResponse = { sources: [source('workspace'), source('rates'), source('drive', "The drive isn't signed in")], kinds: ['cloud'] };

  const DAGBOARDS = ['dashboard:_root.drive.Plan', 'dashboard:_root.rates.FX', 'dashboard:_root.rates.Old', 'dashboard:_root.removed.Lost'];
  const BRICKS = ['drive/plan.make', 'rates/fx.convert', 'rates/old', 'removed/lost', '_root.lib/brickutils/txt.upper'];

  const ports = (settings: ReturnType<typeof storedIn>, list: () => Promise<ListSourcesResponse>): FakePorts => ({
    settingsRepository: settings.repository,
    // The lists leave out the sources the app can't read now
    dagboardRepository: { listSummaries: async () => [summary(ROOT_ORG, PRIVATE_BUCKET, 'Mine'), summary(ROOT_ORG, 'rates', 'FX')] },
    functionCatalog: { list: async () => ({ items: { 'rates/fx.convert': {}, '_root.lib/brickutils/txt.upper': {} } }) },
    workspaceSources: { list },
  });

  it("keeps the stars of a source the app can't read now, and drops the deleted ones', a removed source's too", async () => {
    const settings = storedIn(DAGBOARDS, BRICKS);
    renderFavorites(ONE_ORG, ports(settings, async () => SOURCES));

    await settle(() => expect(settings.dagboards()).toEqual(['dashboard:_root.drive.Plan', 'dashboard:_root.rates.FX']));
    await settle(() => expect(settings.bricks()).toEqual(['drive/plan.make', 'rates/fx.convert', '_root.lib/brickutils/txt.upper']));
  });

  it('drops none while the sources are read, and then the deleted ones', async () => {
    const settings = storedIn(DAGBOARDS, BRICKS);
    let answer: (listed: ListSourcesResponse) => void = () => {};
    const listed = renderFavorites(ONE_ORG, ports(settings, () => new Promise((resolve) => (answer = resolve))));

    // The lists and the settings have loaded
    await settle(() => expect(labels(listed.dagboards)).toEqual(['FX']));
    await settle(() => expect(labels(listed.bricks)).toEqual(['fx.convert', 'txt.upper']));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(settings.repository.saveUserSettings).not.toHaveBeenCalled();

    await act(async () => answer(SOURCES));
    await settle(() => expect(settings.dagboards()).toEqual(['dashboard:_root.drive.Plan', 'dashboard:_root.rates.FX']));
    await settle(() => expect(settings.bricks()).toEqual(['drive/plan.make', 'rates/fx.convert', '_root.lib/brickutils/txt.upper']));
  });
});

describe('the bricks of the libraries the scope names short', () => {
  const SHORT: Scope = { org: ROOT_ORG, rootOrg: ROOT_ORG, privateBucket: PRIVATE_BUCKET, shortLibraries: ['brickutils'], links };
  const ports = (settings: ReturnType<typeof storedIn>): FakePorts => ({
    settingsRepository: settings.repository,
    dagboardRepository: { listSummaries: async () => [] },
    // The catalogue names them by the ids the app gives them
    functionCatalog: { list: async () => ({ items: { 'brickutils/txt.upper': {}, 'brickutils/txt.lower': {}, '_private/double': {} } }) },
  });
  const recent = (listed: Listed | undefined) => listed?.recent?.map((item) => item.id);

  it("are found by the stored ids an earlier release recorded and starred, once each, and keep their stars", async () => {
    localStorage.setItem(RECENT_KEY, JSON.stringify({
      dagboards: [],
      bricks: ['brickutils/txt.upper', '_root.lib/brickutils/txt.lower', '_root.lib/brickutils/txt.upper', '_root.lib/brickutils/gone', '_private/double'],
    }));
    const settings = storedIn([], ['_root.lib/brickutils/txt.upper', '_root.lib/brickutils/gone']);
    const listed = renderFavorites(SHORT, ports(settings));

    await settle(() => expect(recent(listed.bricks)).toEqual(['brickutils/txt.upper', 'brickutils/txt.lower', '_private/double']));
    expect(listed.bricks?.recent?.map((item) => item.starred)).toEqual([true, false, false]);
    expect(labels(listed.bricks)).toEqual(['txt.upper']);
    // The record keeps what it has, but for the brick that's gone, and so do the settings
    await settle(() => expect(settings.bricks()).toEqual(['_root.lib/brickutils/txt.upper']));
    expect(readRecent(ROOT_ORG).bricks).toEqual(['brickutils/txt.upper', '_root.lib/brickutils/txt.lower', '_root.lib/brickutils/txt.upper', '_private/double']);
  });
});

describe('what was opened, in each org', () => {
  const inOrg = (org: string): Scope => ({ org, rootOrg: org, privateBucket: 'home', listing: org, links });
  const ports = (org: string, names: string[]): FakePorts => ({
    settingsRepository: storedIn([], []).repository,
    dagboardRepository: { listSummaries: async () => names.map((name) => summary(org, 'shared', name)) },
    functionCatalog: { list: async () => ({ items: {} }) },
  });
  const recent = (listed: Listed | undefined) => listed?.recent?.map((item) => item.label);

  it("keeps each org's apart, so another org's list drops none of them", async () => {
    recordOpened('acme', 'dagboards', 'shared/Prices');
    recordOpened('acme', 'dagboards', 'shared/Rates');

    const globex = renderFavorites(inOrg('globex'), ports('globex', ['Sales']));
    await settle(() => expect(recent(globex.dagboards)).toEqual([]));
    recordOpened('globex', 'dagboards', 'shared/Sales');
    await settle(() => expect(recent(globex.dagboards)).toEqual(['Sales']));

    const acme = renderFavorites(inOrg('acme'), ports('acme', ['Prices', 'Rates']));
    await settle(() => expect(recent(acme.dagboards)).toEqual(['Rates', 'Prices']));
    expect(readRecent('globex').dagboards).toEqual(['shared/Sales']);
  });

  it("reads the record kept for every org at once until the org keeps its own", () => {
    localStorage.setItem(RECENT_KEY, JSON.stringify({ dagboards: ['shared/Prices'], bricks: [] }));
    expect(readRecent('acme').dagboards).toEqual(['shared/Prices']);
    recordOpened('acme', 'dagboards', 'shared/Rates');
    expect(JSON.parse(localStorage.getItem(recentKey('acme'))!)).toEqual({ dagboards: ['shared/Rates', 'shared/Prices'], bricks: [] });
  });

  it('forgets every org\'s record, and the one kept for all, as the user signs out', () => {
    localStorage.setItem(RECENT_KEY, JSON.stringify({ dagboards: ['shared/Prices'], bricks: [] }));
    recordOpened('acme', 'dagboards', 'shared/Rates');
    recordOpened('globex', 'bricks', 'shared/fx');
    localStorage.setItem('microquant.home', '{}');

    forgetRecent();

    expect(readRecent('acme')).toEqual({ dagboards: [], bricks: [] });
    expect(readRecent('globex')).toEqual({ dagboards: [], bricks: [] });
    expect(localStorage.getItem('microquant.home')).toBe('{}');
  });
});

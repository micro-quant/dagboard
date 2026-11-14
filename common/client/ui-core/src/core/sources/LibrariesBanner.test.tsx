// @vitest-environment jsdom
// The libraries banner over a dagboard in edit mode: which git libraries it
// names, used at several versions, with a newer tag, or at a fork of the user's, which replaces the
// library across the workspace, and that it shows in edit mode only, once
// their check answers; its update, which opens the library's move to one version; and the check of the git
// libraries' versions it makes as the dagboard enters edit mode, once per repo per session.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import type { Backend } from '@microquant/api-core';
import type { GitVersions } from '@microquant/contracts/sources';
import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ViewOnlyContext } from '../../dashboards/providers/ViewOnlyContext.ts';
import { BackendProvider } from '../backend/BackendProvider.tsx';
import useLayoutStore from '../hooks/useLayoutStore.ts';
import {
  LibrariesBanner,
  librariesTitle,
  libraryRows,
  libraryRowText,
} from './LibrariesBanner.tsx';

// The dagboard's nodes, which the banner reads through its context
const dagboard = vi.hoisted(() => ({
  state: { nodesById: {} } as { nodesById: Record<number, NodeType> },
}));
vi.mock(
  '../../dashboards/providers/DagboardProvider/DagboardProvider.tsx',
  () => ({
    useDagboardContext: (selector: (state: unknown) => unknown) =>
      selector(dagboard.state),
  })
);
// The library's moves, which the banner's actions open
const open = vi.hoisted(() => vi.fn());
vi.mock(
  '../../dashboards/edit-mode/node/replace/useLibraryVersionsModal.tsx',
  () => ({ useLibraryVersionsModal: () => open })
);
// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
  }),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const RATES = 'github.com/acme/rates';
const MODELS = 'github.com/acme/models';
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);
const D = 'd'.repeat(40);
const MINE = 'e'.repeat(40);

const node = (functionId: string): NodeType => ({
  type: 'function',
  functionId,
  inputs: [],
  outputs: [],
  settings: [],
});

// rates at v1.0.0 (A) and v1.1.0 (B), models at v2.0.0 (C), and the user's change to rates (MINE)
const NODES: Record<number, NodeType> = {
  1: node(`${RATES}@${A}/fx.convert`),
  2: node(`github.com/Acme/Rates@${B}/fx.convert`),
  3: node(`${RATES}@${B}/fx.invert`),
  4: node(`${MODELS}@${C}/ols`),
  5: node('_root.lib/examples/math.sqrt'),
  6: node(`${RATES}@${A}/fx.convert`),
};

const VERSIONS: Record<string, GitVersions> = {
  [RATES]: {
    repo: RATES,
    tags: [
      { name: 'v1.0.0', commit: A },
      { name: 'v1.1.0', commit: B },
    ],
    head: { branch: 'main', commit: B },
  },
  [MODELS]: {
    repo: MODELS,
    tags: [{ name: 'v2.0.0', commit: C }],
    head: { branch: 'main', commit: C },
  },
};
const checked = (versions = VERSIONS) => new Map(Object.entries(versions));
const tagged = (repo: string, name: string, commit: string) => ({
  ...VERSIONS,
  [repo]: {
    ...VERSIONS[repo]!,
    tags: [...VERSIONS[repo]!.tags, { name, commit }],
  },
});

describe('libraryRows', () => {
  it('names a library used at several versions, newest first, with the bricks at each', () => {
    const rows = libraryRows(NODES, checked());
    expect(rows.map(({ repo }) => repo)).toEqual([RATES]);
    expect(libraryRowText(rows[0]!)).toBe(
      `Uses ${RATES} at 2 versions: v1.1.0 for fx.convert and fx.invert; v1.0.0 for fx.convert.`
    );
  });

  it('names a library with a newer tag, within its major or a new major', () => {
    const rows = libraryRows(NODES, checked(tagged(MODELS, 'v2.1.0', D)));
    expect(rows.map(libraryRowText)).toContain(
      `${MODELS} v2.1.0 is available (you use v2.0.0).`
    );
    const major = libraryRows(NODES, checked(tagged(MODELS, 'v3.0.0', D)));
    expect(major.map(libraryRowText)).toContain(
      `${MODELS} v3.0.0, a new major version, is available (you use v2.0.0).`
    );
  });

  it("names both in one row, and the user's fork, whose bricks stay out of them", () => {
    const versions = tagged(RATES, 'v1.2.0', D);
    versions[RATES] = { ...versions[RATES]!, local: [MINE] };
    const nodes = { ...NODES, 7: node(`${RATES}@${MINE}/fx.invert`) };
    const [row] = libraryRows(nodes, checked(versions));
    expect(row!.inUse.map(({ name }) => name)).toEqual(['v1.1.0', 'v1.0.0']);
    expect(row!.own).toEqual(['fx.invert']);
    expect(libraryRowText(row!)).toBe(
      `Uses ${RATES} at 2 versions: v1.1.0 for fx.convert and fx.invert; v1.0.0 for fx.convert. v1.2.0 is available, after v1.1.0. ${RATES} is forked: your change eeeeeee replaces it in your dagboards.`
    );
    // A row of its own commits only, as one made by hand, says they stay
    expect(libraryRowText({ ...row!, forks: [] })).toContain(
      'fx.invert runs a change of your own, which stays as it is.'
    );
  });

  it("names a library the dagboard runs at the user's fork, with the version it starts on, and a newer tag it's behind", () => {
    const forked = { 1: node(`${RATES}@${MINE}/fx.convert`), 4: NODES[4]! };
    const at = (base?: string) =>
      checked({
        ...VERSIONS,
        [RATES]: {
          ...VERSIONS[RATES]!,
          local: [MINE],
          ...(base !== undefined && { bases: { [MINE]: base } }),
        },
      });
    expect(libraryRows(forked, at(A)).map(libraryRowText)).toEqual([
      `${RATES} is forked: your change eeeeeee, on v1.0.0, replaces it in your dagboards. v1.1.0 is available, after v1.0.0: the app doesn't merge your change into it, so your change stays on v1.0.0.`,
    ]);
    expect(libraryRows(forked, at(B)).map(libraryRowText)).toEqual([
      `${RATES} is forked: your change eeeeeee, on v1.1.0, replaces it in your dagboards.`,
    ]);
    expect(libraryRows(forked, at()).map(libraryRowText)).toEqual([
      `${RATES} is forked: your change eeeeeee replaces it in your dagboards.`,
    ]);
    expect(libraryRows(forked, at(A))[0]!.inUse).toEqual([]);
  });

  it('names none whose check has not answered, or that is used at one version with no newer tag', () => {
    expect(libraryRows(NODES, new Map())).toEqual([]);
    expect(libraryRows({ 2: NODES[2]!, 4: NODES[4]! }, checked())).toEqual([]);
  });
});

describe('librariesTitle', () => {
  const upgraded = tagged(MODELS, 'v2.1.0', D);
  const title = (
    versions: Record<string, GitVersions>,
    nodes: Record<number, NodeType> = NODES
  ) => librariesTitle(libraryRows(nodes, checked(versions)));

  it('names libraries used at several versions', () => {
    expect(title(VERSIONS)).toBe('A library at several versions');
    const nodes = { ...NODES, 7: node(`${MODELS}@${D}/ols`) };
    expect(title(VERSIONS, nodes)).toBe('Libraries at several versions');
  });

  it('names forks where no row has a newer version or several', () => {
    const versions = {
      ...VERSIONS,
      [RATES]: { ...VERSIONS[RATES]!, local: [MINE] },
      [MODELS]: { ...VERSIONS[MODELS]!, local: [D] },
    };
    const forked = { 1: node(`${RATES}@${MINE}/fx.convert`) };
    expect(title(versions, forked)).toBe('A forked library');
    expect(title(versions, { ...forked, 4: node(`${MODELS}@${D}/ols`) })).toBe(
      'Forked libraries'
    );
    expect(title(versions, { ...NODES, 7: forked[1] })).toBe(
      'A library at several versions'
    );
  });

  it('names an update when a row has a newer version, whether or not others use several', () => {
    expect(title(upgraded, { 4: NODES[4]! })).toBe('Update available');
    expect(title(tagged(RATES, 'v1.2.0', D))).toBe('Update available');
    const both = { ...upgraded, [RATES]: tagged(RATES, 'v1.2.0', D)[RATES]! };
    expect(title(both, { 2: NODES[2]!, 4: NODES[4]! })).toBe(
      'Updates available'
    );
    expect(title(upgraded)).toBe('Updates available');
  });
});

describe('LibrariesBanner', () => {
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;
  const gitVersions = vi.fn(async (repo: string) => VERSIONS[repo]!);

  beforeEach(() => {
    window.matchMedia = vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    container = document.createElement('div');
    root = createRoot(container);
    dagboard.state = { nodesById: NODES };
    queryClient = new QueryClient();
    gitVersions.mockClear();
    open.mockClear();
  });

  afterEach(() => {
    act(() => root.unmount());
    useLayoutStore.getState().setDashboardEditMode(undefined);
  });

  const render = (viewOnly = false) =>
    act(() =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <BackendProvider
            backend={
              { workspaceSources: { gitVersions } } as unknown as Backend
            }
          >
            <MantineProvider>
              <ViewOnlyContext.Provider value={viewOnly}>
                <LibrariesBanner />
              </ViewOnlyContext.Provider>
            </MantineProvider>
          </BackendProvider>
        </QueryClientProvider>
      )
    );
  const banner = () =>
    container.querySelector('[data-testid="libraries-banner"]');
  // Lets the checks answer
  const settle = () =>
    act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  const button = (testId: string) =>
    container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  // Lets the checks answer, until the banner offers its update, however busy the machine
  const updateOffered = async () => {
    for (let i = 0; i < 50 && !button('libraries-update'); i++) await settle();
  };

  it('shows in edit mode once the check answers, naming the versions, and not otherwise', async () => {
    render();
    await act(async () => {});
    expect(banner()).toBeNull();
    act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
    await settle();
    expect(banner()?.textContent).toContain(
      `Uses ${RATES} at 2 versions: v1.1.0 for fx.convert and fx.invert; v1.0.0 for fx.convert.`
    );
    expect(banner()?.textContent).toContain(
      'Each version runs in a Python of its own'
    );
    expect(banner()?.textContent).toContain('A library at several versions');
    render(true);
    expect(banner()).toBeNull();
  });

  it('updates a library at several versions to the newest it uses, in place of aligning it', async () => {
    act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
    render();
    await updateOffered();
    expect(button('libraries-update')?.textContent).toBe('Update to v1.1.0');
    expect(container.textContent).not.toContain('Align');
    act(() => button('libraries-update')!.click());
    expect(open).toHaveBeenLastCalledWith(RATES, {
      commit: B,
      tag: 'v1.1.0',
      name: 'v1.1.0',
    });
  });

  it("updates a library to its newer tag, as the banner's update available", async () => {
    gitVersions.mockImplementation(
      async (repo: string) => tagged(RATES, 'v1.2.0', D)[repo]!
    );
    act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
    render();
    await updateOffered();
    expect(banner()?.textContent).toContain('Update available');
    const updates = container.querySelectorAll<HTMLElement>(
      '[data-testid="libraries-update"]'
    );
    expect([...updates].map((update) => update.textContent)).toEqual([
      'Update to v1.2.0',
    ]);
    act(() => updates[0]!.click());
    expect(open).toHaveBeenLastCalledWith(RATES, {
      commit: D,
      tag: 'v1.2.0',
      name: 'v1.2.0',
    });
    gitVersions.mockImplementation(async (repo: string) => VERSIONS[repo]!);
  });

  it('shows nothing when the check fails, or for a dagboard using each library at one version with no newer tag', async () => {
    gitVersions.mockImplementation(async () => {
      throw new Error('github.com has had all the requests it takes');
    });
    act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
    render();
    await settle();
    expect(banner()).toBeNull();
    gitVersions.mockImplementation(async (repo: string) => VERSIONS[repo]!);
    queryClient.clear();
    dagboard.state = { nodesById: { 2: NODES[2]!, 4: NODES[4]! } };
    render();
    await settle();
    expect(banner()).toBeNull();
  });

  it("says a library is forked, in blue, with no update to offer", async () => {
    gitVersions.mockImplementation(async (repo: string) => ({
      ...VERSIONS[repo]!,
      ...(repo === RATES && { local: [MINE], bases: { [MINE]: B } }),
    }));
    dagboard.state = {
      nodesById: { 1: node(`${RATES}@${MINE}/fx.convert`), 4: NODES[4]! },
    };
    act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
    render();
    for (let i = 0; i < 50 && !banner(); i++) await settle();
    expect(banner()?.textContent).toContain('A forked library');
    expect(banner()?.textContent).toContain(
      `${RATES} is forked: your change eeeeeee, on v1.1.0, replaces it in your dagboards.`
    );
    expect(button('libraries-update')).toBeNull();
    expect(banner()?.textContent).not.toContain('Each version runs');
    gitVersions.mockImplementation(async (repo: string) => VERSIONS[repo]!);
  });

  it("checks each git library's versions once as the dagboard enters edit mode, and never outside it", async () => {
    render();
    await act(async () => {});
    expect(gitVersions).not.toHaveBeenCalled();
    act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
    await act(async () => {});
    expect(gitVersions.mock.calls.map(([repo]) => repo).sort()).toEqual([
      'github.com/acme/models',
      'github.com/acme/rates',
    ]);
    // Once per editing session, whatever the editor does in it
    act(() => useLayoutStore.getState().setDashboardEditMode('graph'));
    render();
    await act(async () => {});
    expect(gitVersions).toHaveBeenCalledTimes(2);
    // The next session checks again
    act(() => useLayoutStore.getState().setDashboardEditMode(undefined));
    await act(async () => {});
    expect(gitVersions).toHaveBeenCalledTimes(2);
    act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
    await act(async () => {});
    expect(gitVersions).toHaveBeenCalledTimes(4);
  });

  it("doesn't check a view-only dagboard's", async () => {
    act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
    render(true);
    await act(async () => {});
    expect(gitVersions).not.toHaveBeenCalled();
  });
});

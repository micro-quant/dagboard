// @vitest-environment jsdom
// jsdom provides the browser globals that React and Mantine read.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  addLanguage,
  chooseLocale,
  ENGLISH,
  PSEUDO_LOCALE,
  t,
} from '@microquant/model/core/i18n/locale';
import { pseudoLocalize } from '@microquant/model/core/i18n/pseudo';
import { createRoot, type Root } from 'react-dom/client';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import type { FormFieldConfig } from '../../../../core/appearance/Appearance.types.ts';
import { AppearanceContext } from '../../../../core/appearance/AppearanceProvider.tsx';
import { BackendProvider } from '../../../../core/backend/BackendProvider.tsx';
import { fakeBackend } from '../../../../core/backend/fake-backend.ts';
import {
  ShellSlotsProvider,
  type DagboardGrouping,
  type ShellSlots,
} from '../../../../core/layouts/main-layout/ShellSlots.tsx';
import type { Scope } from '../../../../core/tenant/scope.ts';
import { TenantProvider } from '../../../../core/tenant/TenantProvider.tsx';
import { createMutationStore } from '../../../../core/utils/createMutationStore.ts';
import { DBMDListProcessingControls } from './DBMDListProcessingControls.tsx';
import {
  resetSessionTagView,
  useDagboardTagView,
  type DagboardTagView,
} from './hooks/useDagboardTagView.ts';
import { useDBMDListProcessingStore } from './hooks/useDBMDListProcessingStore.ts';
import { FAVORITE_TAG } from './utils/DBMD-list-processing-utils.ts';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
  }),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// A scope of one org, as the single-user edition provides it. Its values differ from the
// multi-user ones, so a hard-coded value shows up.
const ONE_ORG: Scope = {
  org: 'local',
  rootOrg: 'local',
  privateBucket: 'mine',
  links: {
    home: () => '/',
    dashboards: () => '/dashboards',
    dashboard: (_org, bucket, dashboardId) =>
      `/dashboards/${bucket}/${dashboardId}`,
    storedDashboard: (_org, bucket, dashboardId) =>
      `/dashboards/${bucket}/${dashboardId}`,
    function: (fnInfo) => `/functions/${fnInfo.bucket}/${fnInfo.name}`,
    pagePath: (pathname) => pathname,
  },
};

const BY_ORG: DagboardGrouping[] = [{ value: 'org', label: 'Org' }];

// An edition whose list can group the dagboards by org
const ORG_GROUPING: ShellSlots = { useDagboardGroupings: () => BY_ORG };

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  addLanguage(PSEUDO_LOCALE, async () => ({ pseudo: pseudoLocalize }));
});

beforeEach(() => {
  // a wide screen, where the buttons show their labels
  window.matchMedia = vi.fn((query: string) => ({
    matches: query.includes('min-width'),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  // The pickers scroll their first option into view, and their scroll areas watch their size
  Element.prototype.scrollIntoView = vi.fn();
  globalThis.ResizeObserver = vi.fn(
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  ) as unknown as typeof ResizeObserver;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  resetSessionTagView();
  localStorage.clear();
});

/** What the dagboards list groups by, which it reads from the store the controls change. */
function GroupBy() {
  const [{ groupBy }] = useDBMDListProcessingStore();
  return <output>{groupBy.join(' ')}</output>;
}

/** How the list shows the tags, which the toggle changes. */
function TagView() {
  const [tagView] = useDagboardTagView();
  return <output data-testid="tag-view">{tagView}</output>;
}

// The appearance's setting of the tag view, as the editions have it
const TAG_VIEW_FIELD = {
  name: 'dashboardTags',
  template: { 'homepage.dashboardTags': '$val' },
} as unknown as FormFieldConfig;

/** An appearance whose tag view is `dashboardTags`. */
function appearance(dashboardTags: DagboardTagView) {
  return {
    store: createMutationStore<Record<string, unknown>>(
      { dashboardTags },
      async (state) => state,
      async () => ({})
    ),
    defaults: {
      fields: [TAG_VIEW_FIELD],
      branding: { name: '', title: '', logo: { light: '', dark: '' } },
    },
    reload: () => {},
  };
}

/** A dagboard's summary, as the repository lists it, with `tags`. */
function summary(name: string, tags: string[]) {
  return {
    org: 'local',
    bucket: 'mine',
    name,
    value: {
      mtimeUtc: '2026-11-02T00:00:00Z',
      searchMetadata: { multiValue: { tags: { items: tags } } },
    },
  };
}

async function renderControls({
  scope = ONE_ORG,
  slots = {},
  dashboardTags = 'chips',
  summaries = [],
}: {
  scope?: Scope;
  slots?: ShellSlots;
  dashboardTags?: DagboardTagView;
  summaries?: ReturnType<typeof summary>[];
} = {}) {
  const listSummaries = vi.fn().mockResolvedValue(summaries);
  const backend = fakeBackend({ dagboardRepository: { listSummaries } });

  await act(async () =>
    root.render(
      <BackendProvider backend={backend}>
        <QueryClientProvider client={new QueryClient()}>
          <MantineProvider stylesTransform={emotionTransform}>
            <MantineEmotionProvider>
              <TenantProvider scope={scope}>
                <ShellSlotsProvider slots={slots}>
                  <AppearanceContext.Provider
                    value={appearance(dashboardTags)}
                  >
                    <DBMDListProcessingControls />
                    <GroupBy />
                    <TagView />
                  </AppearanceContext.Provider>
                </ShellSlotsProvider>
              </TenantProvider>
            </MantineEmotionProvider>
          </MantineProvider>
        </QueryClientProvider>
      </BackendProvider>
    )
  );
  return listSummaries;
}

/** The options of the picker behind the button `label`, once it is open. */
async function pickerOptions(label: string) {
  const button = [...container.querySelectorAll('button')].find((b) =>
    b.textContent?.startsWith(label)
  )!;
  act(() => button.click());
  // The popover opens with a transition
  const input = await vi.waitFor(() => {
    const field = container.querySelector<HTMLInputElement>(
      '.mantine-Popover-dropdown input'
    );
    expect(field).not.toBeNull();
    return field!;
  });
  act(() => input.focus());
  await vi.waitFor(() =>
    expect(container.querySelector('[role="option"]')).not.toBeNull()
  );
  return [...container.querySelectorAll('[role="option"]')].map(
    (option) => option.textContent
  );
}

describe('DBMDListProcessingControls under a scope of one org', () => {
  it('lists the dashboards of its org, with no org details from the hostname', async () => {
    const listSummaries = await renderControls();

    expect(listSummaries).toHaveBeenCalledWith('local');
    expect(
      container.querySelector('input[placeholder="Search dagboards..."]')
    ).not.toBeNull();
    expect(container.textContent).toContain('Group by');
  });

  it("lists the dashboards of the scope's listing, where it has one", async () => {
    const listSummaries = await renderControls({
      scope: { ...ONE_ORG, listing: 'everything' },
    });

    expect(listSummaries).toHaveBeenCalledWith('everything');
  });
});

describe('the buttons on a small screen', () => {
  it('show their icons alone, and keep their labels as their names', async () => {
    // A small screen, where no min-width query matches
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
    await renderControls();

    // Each name is the label, then the count of what's picked
    const names = [...container.querySelectorAll('button')]
      .map((b) => b.textContent?.replace(/\d+$/, ''))
      .filter((name) => name?.includes(' by'));
    expect(names).toEqual(['Sort by', 'Group by', 'Filter by']);
    const label = [...container.querySelectorAll('button')]
      .find((b) => b.textContent?.startsWith('Sort by'))!
      .querySelector('.mantine-VisuallyHidden-root');
    expect(label?.textContent).toBe('Sort by');
  });
});

describe('the Group by picker', () => {
  it('offers the Bucket grouping alone, without groupings of the edition', async () => {
    await renderControls();

    expect(await pickerOptions('Group by')).toEqual(['Bucket']);
  });

  it("offers the edition's groupings before Bucket", async () => {
    await renderControls({ slots: ORG_GROUPING });

    expect(await pickerOptions('Group by')).toEqual(['Org', 'Bucket']);
  });
});

describe("the dagboards list's groups", () => {
  it('are the buckets alone without groupings of the edition, with no group for the org', async () => {
    await renderControls();

    expect(container.querySelector('output')!.textContent).toBe('bucket');
  });

  it("are the orgs, then their buckets, where the edition's grouping by org is offered", async () => {
    await renderControls({ slots: ORG_GROUPING });

    expect(container.querySelector('output')!.textContent).toBe('org bucket');
  });
});

describe('the tag view toggle', () => {
  const toggle = (view: string) =>
    container.querySelector<HTMLInputElement>(
      `[aria-label="Tags"] input[value="${view}"]`
    );
  const tagView = () =>
    container.querySelector('[data-testid="tag-view"]')!.textContent;

  it("starts from the appearance's view, and switches it for the session", async () => {
    await renderControls();

    expect(tagView()).toBe('chips');
    expect(toggle('chips')!.checked).toBe(true);
    act(() => toggle('grouped')!.click());
    expect(tagView()).toBe('grouped');
    expect(toggle('grouped')!.checked).toBe(true);
  });

  it('starts grouped by tag where the appearance groups', async () => {
    await renderControls({ dashboardTags: 'grouped' });

    expect(tagView()).toBe('grouped');
    expect(toggle('grouped')!.checked).toBe(true);
  });

  it('is left out where the appearance hides the tags', async () => {
    await renderControls({ dashboardTags: 'hidden' });

    expect(tagView()).toBe('hidden');
    expect(container.querySelector('[aria-label="Tags"]')).toBeNull();
  });
});

describe('the Filter by picker', () => {
  it("offers the favorites under the chip bar's name, then the dagboards' tags", async () => {
    await renderControls({
      summaries: [summary('a', ['sample']), summary('b', ['finance'])],
    });

    const options = await pickerOptions('Filter by');
    expect(options).toEqual(['Favorites', 'sample', 'finance']);
  });

  it("offers a dagboard's own tag favorite as a tag, besides the favorites", async () => {
    await renderControls({ summaries: [summary('My fav', ['favorite'])] });

    const options = await pickerOptions('Filter by');
    expect(options).toEqual(['Favorites', 'favorite']);
  });

  it('shows the favorites picked under their name, and stores them under their key', async () => {
    await renderControls({ summaries: [summary('a', ['sample'])] });

    await pickerOptions('Filter by');
    const favorites = [...container.querySelectorAll('[role="option"]')].find(
      (option) => option.textContent === 'Favorites'
    )!;
    act(() => favorites.dispatchEvent(new MouseEvent('click', { bubbles: true })));

    await vi.waitFor(() =>
      expect(
        [...container.querySelectorAll('.mantine-Pill-label')].map(
          (pill) => pill.textContent
        )
      ).toEqual(['Favorites'])
    );
    expect(JSON.parse(localStorage.getItem('dashboard-filter')!)).toMatchObject(
      { selectedTags: [FAVORITE_TAG] }
    );
  });
});

describe('the controls in another language', () => {
  beforeEach(async () => {
    await chooseLocale({
      language: PSEUDO_LOCALE,
      formats: null,
      timeZone: null,
    });
  });

  afterEach(async () => {
    await chooseLocale(ENGLISH);
  });

  it('name the sort direction button, and the search box, in it', async () => {
    await renderControls();

    await pickerOptions(t('Sort by'));
    const direction = container.querySelector<HTMLButtonElement>(
      '.mantine-Popover-dropdown button.mantine-ActionIcon-root'
    )!;
    expect(direction.getAttribute('aria-label')).toContain(
      pseudoLocalize('Sort descending')
    );
    const search = container.querySelector<HTMLInputElement>(
      'input[placeholder]'
    )!;
    expect(search.placeholder).toContain(pseudoLocalize('Search dagboards...'));
  });
});

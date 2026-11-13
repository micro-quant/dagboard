// @vitest-environment jsdom
// The Settings dialog over a fake backend: its sections and their order, an
// edition's section from the shell, opening at a section, or at the one an address's ?settings=
// names, an earlier section's id opening the
// section it moved to, Storage only for a backend with storage or bundles, as one card a
// group, with the workspace's library name under Advanced, Sources only for one
// with sources side by side,
// Widgets only for one that installs widget packages, the theme's System following the
// browser, Appearance's lines in place of info icons, the search's results in the edition's words
// and the link to the keyboard shortcuts, the appearance panel's button, closing, the focus
// given back once it closes, and the list and the section taking turns on a phone.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { modals } from '@mantine/modals';
import type { WorkspaceStorageStatus } from '@microquant/api-core';
import type { FunctionsMetadataJson } from '@microquant/contracts/shared/faasd';
import type { UserSettingsJson } from '@microquant/contracts/shared/settings';
import { QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openAppearanceEditor } from '../appearance/appearance-editor.ts';
import type { DefaultAppearance } from '../appearance/Appearance.types.ts';
import { AppearanceContext } from '../appearance/AppearanceProvider.tsx';
import { defaultValuesOf } from '../appearance/default-values.ts';
import { BackendProvider } from '../backend/BackendProvider.tsx';
import { fakeBackend, type FakePorts } from '../backend/fake-backend.ts';
import useOverlayStore from '../hooks/useOverlayStore.ts';
import { useRightDrawer } from '../layouts/main-layout/drawers/drawer-store.ts';
import {
  ShellSlotsProvider,
  type SettingsSection,
  type ShellSlots,
} from '../layouts/main-layout/ShellSlots.tsx';
import type { Scope } from '../tenant/scope.ts';
import { TenantProvider } from '../tenant/TenantProvider.tsx';
import { createMutationStore } from '../utils/createMutationStore.ts';
import { queryClient } from '../utils/queryClient.tsx';
import { useAppliedColorScheme } from './hooks/useAppliedColorScheme.ts';
import {
  openSettings,
  openSettingsFromAddress,
  pathOpeningSettings,
} from './openSettings.ts';
import SettingsDialog from './SettingsDialog.tsx';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon({ icon }: { icon: string }, _ref) {
    return <svg data-iconify={icon} />;
  }),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const SCOPE: Scope = {
  org: 'local',
  rootOrg: 'local',
  privateBucket: 'mine',
  // unused here
  links: {} as Scope['links'],
};

const STORAGE: WorkspaceStorageStatus = {
  location: 'browser',
  persisted: false,
};

// The catalogue's bricks: two of the app's libraries, and one of the workspace's
const BRICKS: FunctionsMetadataJson = {
  items: {
    '_root.lib/brickutils/txt.uppercase': {},
    '_root.lib/examples/rates.forward': {},
    '_private/double': {},
  },
};

// What the browser reports, which a test can switch: the system's scheme, and a phone's width
const browser = {
  dark: false,
  narrow: false,
  listeners: new Map<string, Set<(event: { matches: boolean }) => void>>(),
  switchTo(dark: boolean) {
    act(() => {
      browser.dark = dark;
      browser.listeners
        .get(DARK)
        ?.forEach((listener) => listener({ matches: dark }));
    });
  },
};
const DARK = '(prefers-color-scheme: dark)';
const NARROW = '(max-width: 48em)';

let container: HTMLDivElement;
let root: Root;
let stored: UserSettingsJson | null;
let scheme: string;

beforeEach(() => {
  browser.dark = false;
  browser.narrow = false;
  browser.listeners.clear();
  window.matchMedia = vi.fn((query: string) => {
    const listeners = browser.listeners.get(query) ?? new Set();
    browser.listeners.set(query, listeners);
    return {
      matches:
        (query === DARK && browser.dark) ||
        (query === NARROW && browser.narrow),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn((_: string, listener) => listeners.add(listener)),
      removeEventListener: vi.fn((_: string, listener) =>
        listeners.delete(listener)
      ),
      dispatchEvent: vi.fn(),
    };
  }) as unknown as typeof window.matchMedia;
  // The search results' list scrolls to the option picked
  Element.prototype.scrollIntoView = vi.fn();
  globalThis.ResizeObserver = vi.fn(
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  ) as unknown as typeof ResizeObserver;
  stored = null;
  queryClient.clear();
  useOverlayStore.setState({ activeOverlay: null });
  useRightDrawer.setState({ state: 'closed', sheet: false });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

// The scheme the app shows, as the theme provider reads it
function Scheme() {
  scheme = useAppliedColorScheme();
  return null;
}

/** Renders the dialog over a backend with the ports given, and the edition's slots. */
// An edition's appearance, which the appearance's editor edits
const APPEARANCE: DefaultAppearance = {
  fields: [
    {
      label: 'Name',
      name: 'name',
      type: 'str',
      container: 'scalar',
      validation: '^.+$',
      defaultValue: 'Edition',
      section: 'Branding',
      template: { 'branding.name': '$val' },
    },
  ],
  branding: {
    name: 'Edition',
    title: 'Edition',
    logo: { light: '', dark: '' },
  },
};

// An edition's appearance with no name or logo, only its look
const UNBRANDED: DefaultAppearance = {
  ...APPEARANCE,
  fields: [
    {
      label: 'Primary Color',
      name: 'primaryColor',
      type: 'color',
      container: 'scalar',
      validation: undefined,
      defaultValue: '#228be6',
      section: 'Colors',
      template: { 'theme.colors.customPrimary': 'normalColorPalette($val)' },
    },
  ],
};

async function render(
  ports: FakePorts = {},
  slots: ShellSlots = {},
  defaults: DefaultAppearance = APPEARANCE
) {
  const appearance = createMutationStore(
    defaultValuesOf(defaults.fields),
    async (state) => state,
    async () => defaultValuesOf(defaults.fields)
  );
  const backend = fakeBackend({
    settingsRepository: {
      getUserSettings: async () => stored ?? {},
      saveUserSettings: async (_org, _bucket, settings) => {
        stored = settings;
      },
    },
    functionCatalog: { list: async () => BRICKS },
    ...ports,
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <TenantProvider scope={SCOPE}>
              <BackendProvider backend={backend}>
                <ShellSlotsProvider slots={slots}>
                  <AppearanceContext.Provider
                    value={{
                      store: appearance,
                      defaults,
                      reload: () => {},
                    }}
                  >
                    <Scheme />
                    <SettingsDialog />
                  </AppearanceContext.Provider>
                </ShellSlotsProvider>
              </BackendProvider>
            </TenantProvider>
          </MantineEmotionProvider>
        </MantineProvider>
      </QueryClientProvider>
    )
  );
  await settle();
}

/** Lets the queries answer and the requests settle. */
async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  }
}

async function open(section?: string) {
  await act(async () => openSettings(section));
  await settle();
}

/** Opens the dialog at Storage, and its Advanced, where the library name is. */
async function openLibrary() {
  await open('storage');
  await click(document.querySelector('[data-testid="storage-advanced"]'));
}

async function click(element: Element | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => (element as HTMLElement).click());
  await settle();
}

const dialog = () => document.querySelector('[role="dialog"]');
const editor = () =>
  document.querySelector('[data-testid="appearance-editor"]');

/** The list's sections: their ids, labels, icons and statuses. */
const listed = () =>
  [...document.querySelectorAll<HTMLElement>('[data-section]')].map((link) => ({
    id: link.dataset.section,
    label: link.querySelector('.mantine-NavLink-label')?.textContent,
    icon: link
      .querySelector('.mantine-NavLink-section svg')
      ?.getAttribute('data-iconify'),
    // NavLink keeps an empty line for none
    status:
      link.querySelector('.mantine-NavLink-description')?.textContent ||
      undefined,
  }));
const ids = () => listed().map(({ id }) => id);
const link = (id: string) =>
  document.querySelector<HTMLElement>(`[data-section="${id}"]`);

/** The open section's title, or none while the list shows alone. */
const openTitle = () =>
  document.querySelector('[data-testid="settings-section"] h4')?.textContent;

const button = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent === text
  );

const libraryName = () =>
  document.querySelector<HTMLInputElement>('[data-testid="workspace-library"]');
const styles = () =>
  stored?.siteAppearance?.styles as Record<string, unknown> | undefined;

/** Types `value` in the field, as the user does, replacing what it has. */
async function type(input: HTMLInputElement | null, value: string) {
  expect(input).not.toBeNull();
  await act(async () => {
    input!.focus();
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    )!.set!.call(input, value);
    input!.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Leaves the field, as a click elsewhere does. */
async function leave(input: HTMLInputElement | null) {
  await act(async () => input!.blur());
  await settle();
}

/** A segmented control's option, by its label. */
const option = (label: string) =>
  [
    ...document.querySelectorAll<HTMLInputElement>(
      '.mantine-SegmentedControl-input'
    ),
  ].find((input) => input.labels?.[0]?.textContent === label);

/** The open section. */
const section = () =>
  document.querySelector('[data-testid="settings-section"]');
/** A control's label, and its line under the label, by the test id on its wrapper or input. */
const wrapperOf = (testId: string) =>
  document
    .querySelector(`[data-testid="${testId}"]`)
    ?.closest('.mantine-InputWrapper-root');
const labelOf = (testId: string) =>
  wrapperOf(testId)?.querySelector('.mantine-InputWrapper-label')?.textContent;
const lineOf = (testId: string) =>
  wrapperOf(testId)?.querySelector('.mantine-InputWrapper-description')
    ?.textContent;
const searchResults = () =>
  document.querySelector<HTMLInputElement>('[data-testid="search-results"]');

/** How many of the open section's groups have a rule above them. */
const groups = () =>
  [...(section()?.querySelectorAll<HTMLElement>('*') ?? [])].filter(
    (element) => element.style.borderTop !== ''
  ).length;

/** The section's cards: their titles, their lines and their buttons. */
const cards = () =>
  [...document.querySelectorAll<HTMLElement>('[data-settings-card]')].map(
    (card) => ({
      title: card.getAttribute('aria-label'),
      line: card.children[1]?.textContent,
      buttons: [...card.querySelectorAll('button')].map((b) => b.textContent),
    })
  );

// An edition's section, as the single-user app gives its Link AI
const LINK_AI: SettingsSection = {
  id: 'link-ai',
  label: 'Link AI',
  icon: 'tabler:cpu',
  useStatus: () => 'No AI linked',
  Component: () => <p data-testid="link-ai">The AI key form</p>,
};
const HOME: SettingsSection = {
  id: 'home',
  label: 'Home',
  icon: 'tabler:home',
  Component: () => <p>The home&apos;s options</p>,
};

describe('the sections', () => {
  it('list Storage and Appearance in order, each with its icon and status, and open at the first', async () => {
    await render({
      storage: { status: async () => ({ ...STORAGE }) },
      bundles: {},
    });
    await open();

    expect(dialog()?.textContent).toContain('Settings');
    expect(listed()).toEqual([
      {
        id: 'storage',
        label: 'Storage',
        icon: 'tabler:database',
        status: 'This browser',
      },
      {
        id: 'appearance',
        label: 'Appearance',
        icon: 'tabler:palette',
        status: 'Theme: system',
      },
    ]);
    // No Logic Bricks: a save runs the brick when it hasn't been run
    expect(dialog()?.textContent).not.toContain('Run on Save');
    expect(openTitle()).toBe('Storage');
    expect(link('storage')?.getAttribute('aria-current')).toBe('true');
    // The drawer's Workspace rows
    expect(dialog()?.textContent).toContain('Workspace storage');
    expect(dialog()?.textContent).not.toContain('Last export');
    // No reminder to turn off: the first save's warning shows once
    expect(dialog()?.textContent).not.toContain('Remind me to export');
  });

  it('show the one picked in the list', async () => {
    await render({ widgets: { list: async () => [] } });
    await open();
    expect(openTitle()).toBe('Appearance');

    await click(link('widgets'));

    expect(openTitle()).toBe('Widgets');
    expect(link('widgets')?.getAttribute('aria-current')).toBe('true');
    expect(link('appearance')?.getAttribute('aria-current')).toBeNull();
  });

  it("put an edition's sections first, in its order, with their statuses", async () => {
    await render({ bundles: {} }, { settingsSections: [HOME, LINK_AI] });
    await open();

    expect(ids()).toEqual([
      'home',
      'link-ai',
      'storage',
      'appearance',
    ]);
    expect(listed().slice(0, 2)).toEqual([
      { id: 'home', label: 'Home', icon: 'tabler:home', status: undefined },
      {
        id: 'link-ai',
        label: 'Link AI',
        icon: 'tabler:cpu',
        status: 'No AI linked',
      },
    ]);
    expect(openTitle()).toBe('Home');

    await click(link('link-ai'));

    expect(openTitle()).toBe('Link AI');
    expect(document.querySelector('[data-testid="link-ai"]')).not.toBeNull();
  });

  it("open at a section from one of its parts' ids, which it gets, scrolled to that part", async () => {
    // As the single-user app's AI, which took the place of Link AI and AI clients
    const AI: SettingsSection = {
      id: 'ai',
      label: 'AI',
      icon: 'tabler:cpu',
      parts: { 'link-ai': 'source', 'ai-clients': 'apps' },
      Component: ({ part }) => (
        <>
          <div id="settings-part-source">The AI</div>
          <div id="settings-part-apps">The AI apps</div>
          <div data-testid="asked-part">{part ?? 'none'}</div>
        </>
      ),
    };
    const asked = () =>
      document.querySelector('[data-testid="asked-part"]')?.textContent;
    const scrolled: (string | null)[] = [];
    const { scrollIntoView } = Element.prototype;
    // jsdom has no scrolling
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id);
    };
    try {
      await render({}, { settingsSections: [HOME, AI] });
      await open('ai-clients');
      expect(openTitle()).toBe('AI');
      expect(link('ai')?.getAttribute('aria-current')).toBe('true');
      await act(() => new Promise((resolve) => setTimeout(resolve)));
      expect(scrolled).toEqual(['settings-part-apps']);
      // A section that shows one part at a time opens at it
      expect(asked()).toBe('apps');

      // Its own id opens it at the top, with no part asked for
      await click(link('home'));
      await open('ai');
      await act(() => new Promise((resolve) => setTimeout(resolve)));
      expect(openTitle()).toBe('AI');
      expect(scrolled).toEqual(['settings-part-apps']);
      expect(asked()).toBe('none');
    } finally {
      Element.prototype.scrollIntoView = scrollIntoView;
    }
  });

  it.each([
    ['storage', { storage: { status: async () => ({ ...STORAGE }) } }],
    ['bundles', { bundles: {} }],
  ])('have Storage with %s alone', async (_, ports: FakePorts) => {
    await render(ports);
    await open();

    expect(ids()).toEqual(['storage', 'appearance']);
  });

  it('have no Storage or Sources without storage, bundles or sources', async () => {
    await render();
    await open();

    expect(ids()).toEqual(['appearance']);
    expect(dialog()?.textContent).not.toContain('Last export');
    expect(dialog()?.textContent).not.toContain('Library name');
  });

  it("have Sources for a backend with sources side by side, after Storage, with how many the user added", async () => {
    const source = (namespace: string, kind: 'browser' | 'folder') => ({
      namespace,
      kind,
      title: namespace,
      access: 'read-write' as const,
      library: namespace,
      published: false,
      status: { writable: true },
    });
    await render({
      bundles: {},
      workspaceSources: {
        list: async () => ({
          sources: [source('workspace', 'browser'), source('rates', 'folder')],
          kinds: [],
        }),
      },
    });
    await open('sources');

    expect(ids()).toEqual(['storage', 'sources', 'appearance']);
    expect(listed()[1]).toEqual({
      id: 'sources',
      label: 'Sources',
      icon: 'tabler:folders',
      status: '1 source',
    });
    expect(openTitle()).toBe('Sources');
    // A ruled group, with no card and no intro
    expect(cards()).toEqual([]);
    expect(
      [
        ...(dialog()?.querySelectorAll<HTMLElement>(
          '[aria-label="Trusted sources"] button'
        ) ?? []),
      ].map((button) => button.textContent)
    ).toEqual([
      'Add source',
      'Workspace · This browser',
      'rates · Folder',
      'Dagboards',
      'Remove',
    ]);
  });

  it("have Sources alone for a backend with sources and no storage or bundles, saying when there's none added", async () => {
    await render({
      workspaceSources: {
        list: async () => ({
          sources: [
            {
              namespace: 'workspace',
              kind: 'browser',
              title: 'workspace',
              access: 'read-write',
              library: 'workspace',
              published: false,
              status: { writable: true },
            },
          ],
          kinds: [],
        }),
      },
    });
    await open();

    expect(ids()).toEqual(['sources', 'appearance']);
    expect(listed()[0]?.status).toBe('None added');
  });

  it('end with Widgets for a backend that installs widget packages, with how many are installed', async () => {
    await render({ widgets: { list: async () => [] } });
    await open('widgets');

    expect(ids()).toEqual(['appearance', 'widgets']);
    expect(listed().at(-1)).toEqual({
      id: 'widgets',
      label: 'Widgets',
      icon: 'tabler:puzzle',
      status: 'None installed',
    });
    expect(openTitle()).toBe('Widgets');
    expect(dialog()?.textContent).toContain('More widgets, installed by package name');
    expect(dialog()?.textContent).not.toContain('Install from a file');
  });

  it('have no Widgets where the edition leaves it out', async () => {
    await render(
      { widgets: { list: async () => [] } },
      { widgetsSettings: false }
    );
    await open('widgets');

    expect(ids()).toEqual(['appearance']);
    expect(openTitle()).toBe('Appearance');
  });
});

describe('Storage', () => {
  it('is ruled groups, with no card: Workspace storage, Space used, Download workspace and Advanced, with no import and no Share via git', async () => {
    await render({
      storage: { status: async () => ({ ...STORAGE }) },
      bundles: { listSources: async () => [] },
      sources: {},
    });
    await open('storage');

    expect(cards()).toEqual([]);
    expect(labelOf('storage-choice')).toBe('Workspace storage');
    expect(lineOf('storage-choice')).toBe('This browser keeps a copy too.');
    const text = section()!.textContent!;
    const order = [
      'Where the workspace is kept and synced.',
      'Workspace storage',
      'Space used',
      'Download workspace',
      'Advanced',
    ].map((part) => text.indexOf(part));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    const buttons = [
      ...section()!.querySelectorAll<HTMLElement>('.mantine-Button-root'),
    ];
    expect(buttons.map((b) => b.textContent)).toEqual([
      'Ask the browser',
      'Download',
    ]);
    for (const b of buttons) {
      expect([b.dataset.variant, b.dataset.size]).toEqual(['default', 'xs']);
    }
    expect(groups()).toBe(4);
    // Download workspace is the one zip of the workspace, and nothing imports one
    expect(text).not.toContain('Export workspace');
    expect(text).not.toContain('Last export');
    expect(text).not.toContain('Restore from a backup');
    expect(text).not.toContain('Import from a repo or folder');
    expect(dialog()?.textContent).not.toContain('Share via git');
  });

  it('has Download workspace and the library name alone, with no import, for a backend with bundles alone', async () => {
    await render({ bundles: {} });
    await open('storage');

    expect(cards()).toEqual([]);
    expect(
      [...section()!.querySelectorAll('button')]
        .map((b) => b.textContent)
        .filter(Boolean)
    ).toEqual(['Download', 'Advanced']);
    expect(section()?.textContent).not.toContain('Workspace storage');
  });

  it.each(['your-data', 'data'])(
    "opens at %s, Storage's earlier id",
    async (id) => {
      await render({ storage: { status: async () => ({ ...STORAGE }) } });
      await open(id);

      expect(openTitle()).toBe('Storage');
    }
  );

  it('keeps the library name under Advanced, closed until the user opens it', async () => {
    await render({ bundles: {} });
    await open('storage');
    const advanced = document.querySelector('[data-testid="storage-advanced"]');
    expect(advanced?.getAttribute('aria-expanded')).toBe('false');

    await click(advanced);

    expect(advanced?.getAttribute('aria-expanded')).toBe('true');
    expect(libraryName()).not.toBeNull();
    // A field with its label and its line, as the other sections' are, in no card
    expect(labelOf('workspace-library')).toBe('Library name');
    expect(lineOf('workspace-library')).toBe(
      "The folder of the Logic Bricks in the workspace's files, such as workspace/double.py."
    );
    expect(cards()).toEqual([]);
  });
});

describe("Storage's library name", () => {
  it('shows workspace until the user names the library, and saves a name as the user leaves the field', async () => {
    await render({ bundles: {} });
    await openLibrary();
    expect(dialog()?.textContent).toContain('Library name');
    expect(dialog()?.textContent).toContain('such as workspace/double.py.');
    expect(libraryName()?.value).toBe('workspace');

    await type(libraryName(), 'research');
    expect(stored).toBeNull();
    await leave(libraryName());

    expect(styles()?.workspaceLibrary).toBe('research');
    expect(libraryName()?.value).toBe('research');
  });

  it('saves a name when the user presses Enter, and only once', async () => {
    const saveUserSettings = vi.fn(async () => undefined);
    await render({
      storage: { status: async () => ({ ...STORAGE }) },
      settingsRepository: {
        getUserSettings: async () => ({}),
        saveUserSettings,
      },
    });
    await openLibrary();

    await type(libraryName(), ' research ');
    await act(async () =>
      libraryName()!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
      )
    );
    await settle();
    await leave(libraryName());

    expect(saveUserSettings).toHaveBeenCalledTimes(1);
    expect(saveUserSettings.mock.calls[0]).toMatchObject([
      'local',
      'mine',
      { siteAppearance: { styles: { workspaceLibrary: 'research' } } },
    ]);
  });

  it.each(['2fast', 'my lib', 'café', 'research-2'])(
    "refuses %s, which isn't a Python identifier, and saves nothing",
    async (name) => {
      await render({ bundles: {} });
      await openLibrary();

      await type(libraryName(), name);
      await leave(libraryName());

      expect(dialog()?.textContent).toContain(
        'A library name starts with a letter or _, and has only letters, digits and _, with no spaces or accents.'
      );
      expect(libraryName()?.getAttribute('aria-invalid')).toBe('true');
      expect(libraryName()?.value).toBe(name);
      expect(stored).toBeNull();
    }
  );

  it("refuses the name of one of the app's libraries, and says nothing once the user types again", async () => {
    await render({ bundles: {} });
    await openLibrary();

    await type(libraryName(), 'brickutils');
    await leave(libraryName());

    expect(dialog()?.textContent).toContain(
      "brickutils is one of the app's libraries: pick another name."
    );
    expect(stored).toBeNull();

    await type(libraryName(), 'brickutils2');

    expect(dialog()?.textContent).not.toContain(
      "is one of the app's libraries"
    );
  });

  it("takes the app's libraries from Sources, where the backend has them: the built-in ones and each library of the default sources", async () => {
    await render({
      bundles: {},
      // A catalogue that names none of them by a stored id, as with default sources
      functionCatalog: { list: async () => ({ items: { 'brickutils/txt.uppercase': {}, 'examples/math.sqrt': {} } }) },
      workspaceSources: {
        list: async () => ({
          sources: [
            { namespace: 'workspace', kind: 'browser', title: 'workspace', access: 'read-write', library: 'workspace', published: false, status: { writable: true } },
            {
              namespace: 'examples', kind: 'git', title: 'Samples', access: 'read-only', library: 'examples', default: true,
              libraries: ['examples', 'rexamples'], published: false, status: { writable: false },
            },
          ],
          kinds: [],
          builtIn: [{ library: 'legacy' }],
        }),
      },
    });
    await openLibrary();

    for (const name of ['rexamples', 'examples', 'legacy']) {
      await type(libraryName(), name);
      await leave(libraryName());
      expect(dialog()?.textContent).toContain(`${name} is one of the app's libraries: pick another name.`);
    }
    // brickutils is no library of this backend's, as Sources lists them
    await type(libraryName(), 'brickutils');
    await leave(libraryName());
    expect(dialog()?.textContent).not.toContain("is one of the app's libraries");
  });

  it.each([
    ['an empty name', ''],
    ["the default's", 'workspace'],
  ])('goes back to the default with %s, saving none', async (_, name) => {
    stored = {
      siteAppearance: { styles: { workspaceLibrary: 'research' } },
    };
    await render({ bundles: {} });
    await openLibrary();
    expect(libraryName()?.value).toBe('research');

    await type(libraryName(), name);
    await leave(libraryName());

    expect(styles()).not.toHaveProperty('workspaceLibrary');
    expect(libraryName()?.value).toBe('workspace');
  });
});

describe('opening', () => {
  it.each([
    ['a shared section', 'appearance', 'Appearance'],
    ["an edition's section", 'link-ai', 'Link AI'],
  ])('opens at %s', async (_, id, title) => {
    await render({ bundles: {} }, { settingsSections: [HOME, LINK_AI] });

    await open(id);

    expect(openTitle()).toBe(title);
    expect(link(id)?.getAttribute('aria-current')).toBe('true');
  });

  it('opens at the first for an id it has no section for', async () => {
    await render();

    await open('home');

    expect(openTitle()).toBe('Appearance');
  });

  it("opens at the section that the address's ?settings= names, and takes it out of the address", async () => {
    await render({ bundles: {} }, { settingsSections: [HOME, LINK_AI] });
    history.replaceState(null, '', '/about?layout=lg&settings=link-ai#top');

    let opened = false;
    await act(async () => {
      opened = openSettingsFromAddress();
    });
    await settle();

    expect(opened).toBe(true);
    expect(openTitle()).toBe('Link AI');
    expect(`${location.pathname}${location.search}${location.hash}`).toBe(
      '/about?layout=lg#top'
    );
    // Without it, nothing opens
    expect(openSettingsFromAddress()).toBe(false);
    history.replaceState(null, '', '/');
  });

  it("makes the app's path that opens a section, keeping the path's query and hash", async () => {
    expect(pathOpeningSettings('/about', 'account')).toBe(
      '/about?settings=account'
    );
    expect(pathOpeningSettings('/about?layout=lg#top', 'link-ai')).toBe(
      '/about?layout=lg&settings=link-ai#top'
    );
    // A section the path opens already gives way to the one asked for
    expect(pathOpeningSettings('/?settings=storage', 'account')).toBe(
      '/?settings=account'
    );

    await render({ bundles: {} }, { settingsSections: [HOME, LINK_AI] });
    history.replaceState(null, '', pathOpeningSettings('/about', 'link-ai'));
    await act(async () => {
      openSettingsFromAddress();
    });
    await settle();
    expect(openTitle()).toBe('Link AI');
    history.replaceState(null, '', '/');
  });

  it('goes to the section an entry point asks for while it is open', async () => {
    await render({ widgets: { list: async () => [] } });
    await open();

    await open('widgets');

    expect(openTitle()).toBe('Widgets');
  });

  it.each([
    [
      'Escape',
      () =>
        dialog()!.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        ),
    ],
    [
      'its close button',
      () =>
        document
          .querySelector<HTMLButtonElement>('.mantine-Modal-close')!
          .click(),
    ],
  ])('closes with %s', async (_, close) => {
    await render();
    await open();
    expect(dialog()).not.toBeNull();

    await act(async () => close());

    expect(useOverlayStore.getState().activeOverlay).toBeNull();
    // Its content unmounts once its transition ends
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(dialog()).toBeNull();
  });

  it('gives the focus back to what opened it, the first time too, as it mounts once asked for', async () => {
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    trigger.focus();
    // Asked for before it mounts, as CombinedOverlays mounts it only once Settings is first opened
    act(() => openSettings());
    await render();
    expect(dialog()).not.toBeNull();
    expect(document.activeElement).not.toBe(trigger);

    await act(async () =>
      dialog()!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      )
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));

    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("keeps its close button above the section's scrolling content, named Close, with a section scrolled to a part", async () => {
    const AI: SettingsSection = {
      id: 'ai',
      label: 'AI',
      icon: 'tabler:cpu',
      parts: { 'ai-clients': 'apps' },
      Component: () => <div id="settings-part-apps">The AI apps</div>,
    };
    await render({}, { settingsSections: [AI] });

    await open('ai-clients');

    const part = document.getElementById('settings-part-apps');
    const close = document.querySelector<HTMLButtonElement>(
      '[data-testid="settings-section"] .mantine-Modal-close'
    );
    expect(part?.closest('.mantine-ScrollArea-viewport')).not.toBeNull();
    expect(close?.getAttribute('aria-label')).toBe('Close');
    expect(close?.closest('.mantine-ScrollArea-viewport')).toBeNull();
    expect(document.querySelectorAll('.mantine-Modal-close')).toHaveLength(1);

    await act(async () => {
      close!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      close!.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
    });
    await settle();
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(
      'Close'
    );
  });
});

describe('Appearance', () => {
  it('sets the theme to Light, Dark or System, which follows the browser again', async () => {
    browser.dark = true;
    stored = { siteAppearance: { colorScheme: 'light' } };
    await render();
    await open('appearance');

    expect(scheme).toBe('light');
    expect(
      [...document.querySelectorAll('.mantine-SegmentedControl-label')].map(
        (label) => label.textContent
      )
    ).toEqual(['Light', 'Dark', 'System']);
    // in a radio group named by its label, Theme
    const group = document.querySelector<HTMLElement>(
      '[data-testid="theme"] [role="radiogroup"]'
    )!;
    expect(
      document.getElementById(group.getAttribute('aria-labelledby') ?? '')
        ?.textContent
    ).toBe('Theme');
    expect(option('Light')?.checked).toBe(true);
    expect(link('appearance')?.textContent).toContain('Theme: light');

    await click(option('System'));

    expect(scheme).toBe('dark');
    expect(stored?.siteAppearance).not.toHaveProperty('colorScheme');
    expect(option('System')?.checked).toBe(true);
    expect(link('appearance')?.textContent).toContain('Theme: system');
    browser.switchTo(false);
    expect(scheme).toBe('light');

    await click(option('Dark'));

    expect(scheme).toBe('dark');
    expect(stored?.siteAppearance?.colorScheme).toBe('dark');
    browser.switchTo(true);
    browser.switchTo(false);
    expect(scheme).toBe('dark');
  });

  it('has no intro and no line under its labels, and no info icon beside them', async () => {
    await render();
    await open('appearance');

    expect(section()?.textContent).not.toContain(
      "Theme, search and the app's look."
    );
    expect(lineOf('theme')).toBeUndefined();
    expect(lineOf('search-results')).toBeUndefined();
    expect(
      section()?.querySelector('[data-iconify="tabler:info-circle"]')
    ).toBeNull();
  });

  it("calls the search's results Spotlight Results, as studio does, and saves the one picked", async () => {
    await render();
    await open('appearance');
    expect(labelOf('search-results')).toBe('Spotlight Results');
    expect(searchResults()?.value).toBe('Everything');

    await click(searchResults());
    await click(
      [...document.querySelectorAll('[role="option"]')].find(
        (option) => option.textContent === 'What fits the page'
      )
    );

    expect(stored?.siteAppearance?.styles).toMatchObject({
      spotlightResults: 'contextual',
    });
    expect(searchResults()?.value).toBe('What fits the page');
  });

  it("calls them as an edition's search words say, as the app's Search shows", async () => {
    await render({}, { searchWords: { resultsLabel: 'Search shows' } });
    await open('appearance');

    expect(labelOf('search-results')).toBe('Search shows');
    expect(dialog()?.textContent).not.toContain('Spotlight Results');
  });

  it('shows no keyboard shortcuts, nor a switch or a link for them, which only the shortcuts dialog lists', async () => {
    const opened = vi.spyOn(modals, 'open');
    // Saved before, when the switch showed them; it's kept, and nothing reads it
    stored = { siteAppearance: { displayKeyboardShortcuts: true } };
    await render();
    await open('appearance');

    expect(
      document.querySelector('[data-testid="display-keyboard-shortcuts"]')
    ).toBeNull();
    expect(dialog()?.textContent).not.toMatch(/keyboard shortcuts|⌘/i);
    expect(opened).not.toHaveBeenCalled();

    // Saving another setting keeps it as it was
    await click(searchResults());
    await click(
      [...document.querySelectorAll('[role="option"]')].find(
        (option) => option.textContent === 'What fits the page'
      )
    );
    expect(stored?.siteAppearance?.displayKeyboardShortcuts).toBe(true);
  });

  it("opens the appearance's editor in the section's place, for a user who can edit it, and not in the right sidebar", async () => {
    await render({}, { useCanEditAppearance: () => true });
    await open('appearance');

    await click(button('Customize'));

    // The editor loads as it first opens
    await vi.waitFor(() => expect(editor()).not.toBeNull(), { timeout: 5000 });
    expect(editor()?.querySelector('input')?.value).toBe('Edition');
    expect(useRightDrawer.getState()).toMatchObject({
      state: 'closed',
      sheet: false,
    });
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'settings',
      section: 'appearance',
    });

    // Its breadcrumb's Appearance goes back, with no changes to ask about
    await click(button('Appearance'));
    expect(editor()).toBeNull();
    expect(button('Customize')).toBeDefined();
  });

  it("opens at the appearance's editor from studio's Site Settings, and at Appearance's own settings next time", async () => {
    await render({}, { useCanEditAppearance: () => true });
    await act(async () => openAppearanceEditor());
    await settle();
    // The editor loads as it first opens
    await vi.waitFor(() => expect(editor()).not.toBeNull(), { timeout: 5000 });

    await act(async () => useOverlayStore.getState().setActiveOverlay(null));
    await vi.waitFor(() => expect(dialog()).toBeNull());
    await open('appearance');
    expect(editor()).toBeNull();
    expect(button('Customize')).toBeDefined();
  });

  it('names the editor after what it edits: branding and colors where the appearance has a name or logo, colors and fonts where it has none', async () => {
    await render({}, { useCanEditAppearance: () => true });
    await open('appearance');
    expect(dialog()?.textContent).toContain('Branding and colors');
    expect(dialog()?.textContent).toContain(
      "The app's name, logo, colors, fonts and charts."
    );
    await click(button('Customize'));
    await vi.waitFor(() => expect(editor()).not.toBeNull(), { timeout: 5000 });
    expect(editor()?.textContent).toContain('Branding and colors');
    await act(async () => useOverlayStore.getState().setActiveOverlay(null));
    await vi.waitFor(() => expect(dialog()).toBeNull());

    await render({}, { useCanEditAppearance: () => true }, UNBRANDED);
    await open('appearance');
    expect(dialog()?.textContent).toContain('Colors and fonts');
    expect(dialog()?.textContent).toContain(
      "The app's colors, fonts, borders and charts."
    );
    expect(dialog()?.textContent).not.toContain('Branding');
    await click(button('Customize'));
    await vi.waitFor(() => expect(editor()).not.toBeNull(), { timeout: 5000 });
    expect(editor()?.textContent).toContain('Colors and fonts');
    expect(editor()?.textContent).not.toContain('Branding');
  });

  it.each([
    ['without useCanEditAppearance', {}],
    ['when the user cannot edit it', { useCanEditAppearance: () => false }],
  ])(
    'has no button to the appearance panel %s',
    async (_, slots: ShellSlots) => {
      await render({}, slots);
      await open('appearance');

      expect(dialog()?.textContent).toContain('Theme');
      expect(button('Customize')).toBeUndefined();
    }
  );
});

describe('on a phone', () => {
  beforeEach(() => {
    browser.narrow = true;
  });

  it('shows the list first, then the section with a back button to the list', async () => {
    await render({ bundles: {} }, { settingsSections: [LINK_AI] });
    await open();

    expect(ids()).toEqual([
      'link-ai',
      'storage',
      'appearance',
    ]);
    expect(openTitle()).toBeUndefined();

    await click(link('appearance'));

    expect(openTitle()).toBe('Appearance');
    expect(ids()).toEqual([]);

    await click(document.querySelector('[aria-label="Back"]'));

    expect(openTitle()).toBeUndefined();
    expect(ids()).toHaveLength(3);
  });

  it("moves the focus to the section's title as it opens, and back to its line on Back", async () => {
    await render({ bundles: {} }, { settingsSections: [LINK_AI] });
    await open();

    // The line pressed goes as the section takes the list's place
    link('appearance')!.focus();
    await click(link('appearance'));
    const title = document.querySelector('[data-testid="settings-section"] h4');
    expect(document.activeElement).toBe(title);

    // So does Back, as the list comes back
    const back = document.querySelector<HTMLElement>('[aria-label="Back"]')!;
    back.focus();
    await click(back);
    expect(document.activeElement).toBe(link('appearance'));
  });

  it('opens at the section asked for, with its back button, and the close button in the header', async () => {
    await render({}, { settingsSections: [LINK_AI] });

    await open('link-ai');

    expect(openTitle()).toBe('Link AI');
    expect(document.querySelector('[aria-label="Back"]')).not.toBeNull();
    // The close button stays beside Settings, outside the section
    const close = document.querySelectorAll('.mantine-Modal-close');
    expect(close).toHaveLength(1);
    expect(close[0]!.getAttribute('aria-label')).toBe('Close');
    expect(close[0]!.closest('[data-testid="settings-section"]')).toBeNull();
  });
});

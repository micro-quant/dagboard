// @vitest-environment jsdom
// jsdom provides the browser globals that React and the settings converter read.
import { act } from 'react';
import type { SettingsRepository } from '@microquant/api-core';
import type { UserSettingsJson } from '@microquant/contracts/shared/settings';
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
  type UseQueryResult,
} from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendProvider } from '../../backend/BackendProvider.tsx';
import { fakeBackend } from '../../backend/fake-backend.ts';
import { storageFullMessage } from '../../backend/errors.ts';
import type { Scope } from '../../tenant/scope.ts';
import { TenantProvider } from '../../tenant/TenantProvider.tsx';
import type { UserSettings } from '../../types/UserSettings.ts';
import { queryClient } from '../../utils/queryClient.tsx';
import { fromUserSettings } from './converters/user-settings-converter.ts';
import { useAppliedColorScheme } from './useAppliedColorScheme.ts';
import { DEFAULT_USER_SETTINGS, useUserSettings } from './useUserSettings.ts';
import useUserSettingsSaver, {
  useUserSettingsMutations,
} from './useUserSettingsSaver.ts';

const { notifyError } = vi.hoisted(() => ({ notifyError: vi.fn() }));
vi.mock(
  '@microquant/ui-kit/core/utils/notification-utils.tsx',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    notifyError,
  })
);

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// User settings live in the root org, whichever org the user works in
const SCOPE: Scope = {
  org: 'acme',
  rootOrg: 'test',
  privateBucket: 'home',
  // unused here
  links: {} as Scope['links'],
};

const STORED: UserSettingsJson = {
  favourites: ['dashboard:test.home.prices'],
  siteAppearance: {
    colorScheme: 'light',
    displayKeyboardShortcuts: true,
    styles: {
      spotlightResults: 'contextual',
      functionPage: { runOnSave: true },
    },
  },
};

const LOADED: UserSettings = {
  colorScheme: 'light',
  displayKeyboardShortcuts: true,
  favoriteDashboards: ['dashboard:test.home.prices'],
  spotlightResults: 'contextual',
  functionPage: { runOnSave: true },
};

let root: Root;
let hooks: {
  settings: UseQueryResult<UserSettings, Error>;
  colorScheme: ReturnType<typeof useAppliedColorScheme>;
  saver: ReturnType<typeof useUserSettingsSaver>;
  mutations: ReturnType<typeof useUserSettingsMutations>;
};

function HooksProbe() {
  hooks = {
    settings: useUserSettings(),
    colorScheme: useAppliedColorScheme(),
    saver: useUserSettingsSaver(),
    mutations: useUserSettingsMutations(),
  };
  return null;
}

// The system's color scheme as the browser reports it, which a test can switch
const system = {
  dark: false,
  listeners: new Set<(event: { matches: boolean }) => void>(),
  switchTo(dark: boolean) {
    act(() => {
      system.dark = dark;
      system.listeners.forEach((listener) => listener({ matches: dark }));
    });
  },
};
const DARK = '(prefers-color-scheme: dark)';

async function render(
  settingsRepository: Partial<SettingsRepository>,
  scope: Scope = SCOPE
) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <TenantProvider scope={scope}>
          <BackendProvider backend={fakeBackend({ settingsRepository })}>
            <HooksProbe />
          </BackendProvider>
        </TenantProvider>
      </QueryClientProvider>
    )
  );
  await settle(() => expect(hooks.settings.isFetched).toBe(true));
}

// Lets the fakes answer and React render, until the check passes
function settle(check: () => void) {
  return vi.waitFor(async () => {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    check();
  });
}

// A repository that keeps what's saved, as the editions' do, so that each save reads the one
// before it
function storedIn(initial: UserSettingsJson) {
  let stored = initial;
  return {
    getUserSettings: vi.fn(async () => stored),
    saveUserSettings: vi.fn(
      async (_org: string, _bucket: string, settings: UserSettingsJson) => {
        stored = settings;
      }
    ),
  };
}

beforeEach(() => {
  system.dark = false;
  system.listeners.clear();
  window.matchMedia = vi.fn(
    (query: string) =>
      ({
        matches: query === DARK && system.dark,
        media: query,
        addEventListener: (_: string, listener: () => void) =>
          query === DARK && system.listeners.add(listener),
        removeEventListener: (_: string, listener: () => void) =>
          system.listeners.delete(listener),
      }) as unknown as MediaQueryList
  );
  root = createRoot(document.createElement('div'));
});

afterEach(() => {
  act(() => root.unmount());
  queryClient.clear();
  vi.restoreAllMocks();
  notifyError.mockClear();
});

describe('useUserSettings', () => {
  it("loads the settings from the root org's private bucket, under the persisted query key", async () => {
    const getUserSettings = vi.fn(async () => STORED);

    await render({ getUserSettings });

    expect(getUserSettings).toHaveBeenCalledWith('test', 'home');
    expect(hooks.settings.data).toEqual(LOADED);
    expect(queryClient.getQueryData(['user-settings'])).toEqual(LOADED);
  });

  it('uses the settings already cached under that key', async () => {
    const getUserSettings = vi.fn(async () => STORED);
    queryClient.setQueryData(['user-settings'], LOADED);

    await render({ getUserSettings });

    expect(hooks.settings.data).toEqual(LOADED);
    expect(getUserSettings).not.toHaveBeenCalled();
  });

  it('reads the export reminder back from the styles, with the fields that have the right type', async () => {
    const styles = STORED.siteAppearance!.styles!;
    await render({
      getUserSettings: async () => ({
        ...STORED,
        siteAppearance: {
          ...STORED.siteAppearance,
          styles: {
            ...styles,
            exportReminder: {
              lastExport: '2026-10-18T10:00:00.000Z',
              firstSaveWarning: 7,
              // The reminder's line's, as earlier versions kept it
              off: true,
              laterUntil: '2026-10-19T10:00:00.000Z',
            },
          },
        },
      }),
    });

    expect(hooks.settings.data).toEqual({
      ...LOADED,
      exportReminder: { lastExport: '2026-10-18T10:00:00.000Z' },
    });
  });

  it("reads the workspace's library and the dagboards whose results are kept back from the styles, with the values that have the right type", async () => {
    const styles = STORED.siteAppearance!.styles!;
    await render({
      getUserSettings: async () => ({
        ...STORED,
        siteAppearance: {
          ...STORED.siteAppearance,
          styles: {
            ...styles,
            workspaceLibrary: 'research',
            committedResults: ['prices', 7, 'rates'],
            gitRemote: 'https://github.com/ada/dagboards',
          },
        },
      }),
    });

    expect(hooks.settings.data).toEqual({
      ...LOADED,
      workspaceLibrary: 'research',
      committedResults: ['prices', 'rates'],
      gitRemote: 'https://github.com/ada/dagboards',
    });
  });

  it('reads the starred bricks back from the styles, with the ids that are strings, and leaves them out with none', async () => {
    const styles = STORED.siteAppearance!.styles!;
    const stored = (
      favoriteBricks?: (typeof styles)[string]
    ): UserSettingsJson => ({
      ...STORED,
      siteAppearance: {
        ...STORED.siteAppearance,
        styles:
          favoriteBricks === undefined ? styles : { ...styles, favoriteBricks },
      },
    });
    await render({
      getUserSettings: async () => stored(['_private/times21', 7]),
    });
    expect(hooks.settings.data).toEqual({
      ...LOADED,
      favoriteBricks: ['_private/times21'],
    });

    // Settings saved before them, or with none, load as they were
    for (const favoriteBricks of [undefined, [], 'not a list']) {
      queryClient.clear();
      await render({ getUserSettings: async () => stored(favoriteBricks) });
      expect(hooks.settings.data).toEqual(LOADED);
    }
  });

  it('leaves out an empty library name, no kept results and an empty or mistyped repo URL, as it does unset ones', async () => {
    const styles = STORED.siteAppearance!.styles!;
    for (const gitRemote of ['', 7]) {
      queryClient.clear();
      await render({
        getUserSettings: async () => ({
          ...STORED,
          siteAppearance: {
            ...STORED.siteAppearance,
            styles: {
              ...styles,
              workspaceLibrary: '',
              committedResults: [],
              gitRemote,
            },
          },
        }),
      });

      expect(hooks.settings.data).toEqual(LOADED);
    }
  });

  it.each([
    [false, 'light'],
    [true, 'dark'],
  ])(
    "shows a user who never chose a scheme the system's (dark: %s)",
    async (dark, colorScheme) => {
      system.dark = dark;

      await render({ getUserSettings: async () => ({ favourites: [] }) });

      expect(hooks.settings.data?.colorScheme).toBeUndefined();
      expect(hooks.colorScheme).toBe(colorScheme);
    }
  );

  it('follows the system as it switches, until the user picks a scheme', async () => {
    const saveUserSettings = vi.fn(async () => undefined);
    await render({
      getUserSettings: async () => ({ favourites: [] }),
      saveUserSettings,
    });

    system.switchTo(true);
    expect(hooks.colorScheme).toBe('dark');

    // the user picks the other one
    await act(() => hooks.mutations.toggleColorScheme());
    await settle(() => expect(hooks.settings.data?.colorScheme).toBe('light'));
    expect(saveUserSettings).toHaveBeenCalledWith('test', 'home', {
      favourites: [],
      siteAppearance: {
        colorScheme: 'light',
        displayKeyboardShortcuts: false,
        styles: {
          spotlightResults: 'global',
          functionPage: { runOnSave: false },
        },
      },
    });

    system.switchTo(false);
    system.switchTo(true);
    expect(hooks.colorScheme).toBe('light');
  });

  it("follows the system's again once the user picks System, and saves no scheme", async () => {
    system.dark = true;
    const saveUserSettings = vi.fn(async () => undefined);
    await render({ getUserSettings: async () => STORED, saveUserSettings });
    expect(hooks.colorScheme).toBe('light');

    await act(() => hooks.mutations.setColorScheme(undefined));

    await settle(() => expect(hooks.colorScheme).toBe('dark'));
    expect(hooks.settings.data).not.toHaveProperty('colorScheme');
    expect(saveUserSettings).toHaveBeenCalledWith('test', 'home', {
      ...STORED,
      siteAppearance: {
        displayKeyboardShortcuts: true,
        styles: STORED.siteAppearance!.styles,
      },
    });
    system.switchTo(false);
    expect(hooks.colorScheme).toBe('light');
  });

  it("keeps the scheme the user chose, whatever the system's", async () => {
    system.dark = true;

    await render({ getUserSettings: async () => STORED });

    expect(hooks.settings.data?.colorScheme).toBe('light');
    expect(hooks.colorScheme).toBe('light');
  });

  it('ignores a stored scheme that is neither light nor dark', async () => {
    system.dark = true;

    await render({
      getUserSettings: async () => ({
        ...STORED,
        siteAppearance: { ...STORED.siteAppearance, colorScheme: '' },
      }),
    });

    expect(hooks.settings.data?.colorScheme).toBeUndefined();
    expect(hooks.colorScheme).toBe('dark');
  });

  it('uses the defaults, and logs no error, when the user has no settings yet', async () => {
    const error = vi.spyOn(console, 'error');

    await render({ getUserSettings: async () => null });

    expect(hooks.settings.data).toEqual(
      fromUserSettings(DEFAULT_USER_SETTINGS)
    );
    expect(error).not.toHaveBeenCalled();
  });

  it("falls back to the defaults when the settings can't be loaded", async () => {
    const error = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const failure = new Response('{"code":14}', { status: 503 });

    await render({ getUserSettings: vi.fn(() => Promise.reject(failure)) });

    expect(hooks.settings.data).toEqual(
      fromUserSettings(DEFAULT_USER_SETTINGS)
    );
    expect(error).toHaveBeenCalledWith(
      'failed to retrieve user settings',
      failure
    );
  });
});

describe('useUserSettingsSaver', () => {
  it("saves the settings to the root org's private bucket and caches them", async () => {
    const saveUserSettings = vi.fn(async () => undefined);
    await render({ getUserSettings: async () => STORED, saveUserSettings });
    const changed: UserSettings = { ...LOADED, colorScheme: 'dark' };

    const saved = await act(() =>
      hooks.saver.mutateAsync({ change: () => changed })
    );

    const expected: UserSettingsJson = {
      ...STORED,
      siteAppearance: { ...STORED.siteAppearance, colorScheme: 'dark' },
    };
    expect(saveUserSettings).toHaveBeenCalledWith('test', 'home', expected);
    expect(saved).toEqual(expected);
    await settle(() => expect(hooks.settings.data).toEqual(changed));
  });

  it('keeps the cached settings when the save fails', async () => {
    const failure = new Response('{"code":7}', { status: 403 });
    await render({
      getUserSettings: async () => STORED,
      saveUserSettings: () => Promise.reject(failure),
    });

    await act(() =>
      expect(
        hooks.saver.mutateAsync({
          change: (settings) => ({ ...settings, colorScheme: 'dark' }),
        })
      ).rejects.toBe(failure)
    );

    expect(hooks.settings.data).toEqual(LOADED);
  });
});

describe('useUserSettingsMutations', () => {
  it("says that a change wasn't saved, and resolves once its save has ended, however it ends", async () => {
    const saveUserSettings = vi.fn(() =>
      Promise.reject(new DOMException('', 'QuotaExceededError'))
    );
    await render({ getUserSettings: async () => STORED, saveUserSettings });

    await act(() =>
      hooks.mutations.toggleFavoriteDashboard('test', 'rates', 'home')
    );

    expect(saveUserSettings).toHaveBeenCalledTimes(1);
    expect(notifyError).toHaveBeenCalledWith(
      "Couldn't save your settings",
      storageFullMessage()
    );
    expect(hooks.settings.data).toEqual(LOADED);
  });

  it("drops a deleted dagboard's star quietly when its save fails, since the user didn't ask for it", async () => {
    const saveUserSettings = vi.fn(() => Promise.reject(new Error('down')));
    await render({
      getUserSettings: async () => ({
        ...STORED,
        favourites: ['dashboard:test.home.prices', 'dashboard:test.home.gone'],
      }),
      saveUserSettings,
    });

    await act(() =>
      hooks.mutations.dropFavoriteDashboards(
        (favorite) => favorite !== 'dashboard:test.home.gone'
      )
    );

    expect(saveUserSettings).toHaveBeenCalledTimes(1);
    expect(notifyError).not.toHaveBeenCalled();
  });

  it('keeps no finished save in the mutation cache beyond the one each hook shows', async () => {
    await render(storedIn(STORED));

    for (let i = 0; i < 5; i++) {
      await act(() => hooks.mutations.dropFavoriteDashboards(() => true));
    }

    // One per hook: the one useUserSettingsMutations shows, which a later save replaces
    await settle(() =>
      expect(queryClient.getMutationCache().getAll()).toHaveLength(1)
    );
  });

  it("saves another setting without the system's scheme, so the app keeps following the system", async () => {
    system.dark = true;
    const saveUserSettings = vi.fn(async () => undefined);
    const { colorScheme: _, ...unpicked } = STORED.siteAppearance!;
    await render({
      getUserSettings: async () => ({ ...STORED, siteAppearance: unpicked }),
      saveUserSettings,
    });

    await act(() =>
      hooks.mutations.toggleFavoriteDashboard('test', 'rates', 'home')
    );
    await settle(() => expect(saveUserSettings).toHaveBeenCalled());

    expect(saveUserSettings).toHaveBeenCalledWith('test', 'home', {
      favourites: ['dashboard:test.home.prices', 'dashboard:test.home.rates'],
      siteAppearance: unpicked,
    });
    system.switchTo(false);
    expect(hooks.colorScheme).toBe('light');
  });

  it("drops the favorites it's told to, such as a deleted dagboard's, and saves nothing when it drops none", async () => {
    const saveUserSettings = vi.fn(async () => undefined);
    await render({
      getUserSettings: async () => ({
        ...STORED,
        favourites: ['dashboard:test.home.prices', 'dashboard:test.home.gone'],
      }),
      saveUserSettings,
    });

    await act(() => hooks.mutations.dropFavoriteDashboards(() => true));
    expect(saveUserSettings).not.toHaveBeenCalled();

    await act(() =>
      hooks.mutations.dropFavoriteDashboards(
        (favorite) => favorite !== 'dashboard:test.home.gone'
      )
    );
    await settle(() =>
      expect(hooks.settings.data?.favoriteDashboards).toEqual([
        'dashboard:test.home.prices',
      ])
    );
    expect(saveUserSettings).toHaveBeenCalledTimes(1);
    expect(saveUserSettings).toHaveBeenCalledWith(
      'test',
      'home',
      expect.objectContaining({ favourites: ['dashboard:test.home.prices'] })
    );
  });

  it("moves a moved dagboard's star to its new place, where it was in the list, and saves nothing for one that wasn't starred", async () => {
    const saveUserSettings = vi.fn(async () => undefined);
    await render({
      getUserSettings: async () => ({
        ...STORED,
        favourites: ['dashboard:test.home.prices', 'dashboard:test.home.rates'],
      }),
      saveUserSettings,
    });

    await act(() =>
      hooks.mutations.moveFavoriteDashboard(
        { org: 'test', bucket: 'home', id: 'unstarred' },
        { org: 'test', bucket: 'acme', id: 'unstarred' }
      )
    );
    expect(saveUserSettings).not.toHaveBeenCalled();

    await act(() =>
      hooks.mutations.moveFavoriteDashboard(
        { org: 'test', bucket: 'home', id: 'prices' },
        { org: 'test', bucket: 'acme', id: 'prices' }
      )
    );
    await settle(() =>
      expect(hooks.settings.data?.favoriteDashboards).toEqual([
        'dashboard:test.acme.prices',
        'dashboard:test.home.rates',
      ])
    );
    expect(saveUserSettings).toHaveBeenCalledTimes(1);
  });

  it("stars and unstars a brick, drops the ones it's told to, and saves none once there's none", async () => {
    const repository = storedIn(STORED);
    const { saveUserSettings } = repository;
    await render(repository);
    const saved = () =>
      (
        saveUserSettings.mock.calls.at(-1) as unknown as [
          string,
          string,
          UserSettingsJson,
        ]
      )[2].siteAppearance?.styles;

    await act(() => hooks.mutations.toggleFavoriteBrick('_private/times21'));
    await settle(() =>
      expect(hooks.settings.data?.favoriteBricks).toEqual(['_private/times21'])
    );
    await act(() => hooks.mutations.toggleFavoriteBrick('_private/plus21'));
    await settle(() =>
      expect(hooks.settings.data?.favoriteBricks).toEqual([
        '_private/times21',
        '_private/plus21',
      ])
    );
    expect(saved()).toEqual({
      ...STORED.siteAppearance!.styles,
      favoriteBricks: ['_private/times21', '_private/plus21'],
    });

    await act(() => hooks.mutations.dropFavoriteBricks(() => true));
    expect(saveUserSettings).toHaveBeenCalledTimes(2);
    await act(() =>
      hooks.mutations.dropFavoriteBricks((id) => id !== '_private/plus21')
    );
    await settle(() =>
      expect(hooks.settings.data?.favoriteBricks).toEqual(['_private/times21'])
    );

    await act(() => hooks.mutations.toggleFavoriteBrick('_private/times21'));
    await settle(() =>
      expect(hooks.settings.data).not.toHaveProperty('favoriteBricks')
    );
    expect(saved()).toEqual(STORED.siteAppearance!.styles);
  });

  it("unstars a library's brick that an earlier release starred by its stored id, by the id the app gives it now", async () => {
    const repository = storedIn({
      ...STORED,
      siteAppearance: {
        ...STORED.siteAppearance,
        styles: {
          ...STORED.siteAppearance!.styles,
          favoriteBricks: ['_root.lib/brickutils/txt.upper', 'home/double'],
        },
      },
    });
    await render(repository, { ...SCOPE, shortLibraries: ['brickutils'] });

    await act(() =>
      hooks.mutations.toggleFavoriteBrick('brickutils/txt.upper')
    );
    await settle(() =>
      expect(hooks.settings.data?.favoriteBricks).toEqual(['home/double'])
    );
    await act(() =>
      hooks.mutations.toggleFavoriteBrick('brickutils/txt.upper')
    );
    await settle(() =>
      expect(hooks.settings.data?.favoriteBricks).toEqual([
        'home/double',
        '_root.lib/brickutils/txt.upper',
      ])
    );
  });

  it("stars a library's brick by its stored id, which a release without default sources finds too, and any other brick by its id", async () => {
    const repository = storedIn(STORED);
    const { saveUserSettings } = repository;
    await render(repository, { ...SCOPE, shortLibraries: ['brickutils'] });

    await act(() =>
      hooks.mutations.toggleFavoriteBrick('brickutils/txt.upper')
    );
    await act(() => hooks.mutations.toggleFavoriteBrick('rates/fx.convert'));
    await settle(() =>
      expect(hooks.settings.data?.favoriteBricks).toEqual([
        '_root.lib/brickutils/txt.upper',
        'rates/fx.convert',
      ])
    );
    expect(
      (
        saveUserSettings.mock.calls.at(-1) as unknown as [
          string,
          string,
          UserSettingsJson,
        ]
      )[2].siteAppearance?.styles
    ).toEqual({
      ...STORED.siteAppearance!.styles,
      favoriteBricks: ['_root.lib/brickutils/txt.upper', 'rates/fx.convert'],
    });

    // Its short id unstars it
    await act(() =>
      hooks.mutations.toggleFavoriteBrick('brickutils/txt.upper')
    );
    await settle(() =>
      expect(hooks.settings.data?.favoriteBricks).toEqual(['rates/fx.convert'])
    );
  });

  it('saves changes asked for together one after the other, each over the one before it, as a star and a drop from the same render', async () => {
    // Each save waits until the test lets it finish
    const finish: (() => void)[] = [];
    let stored: UserSettingsJson = {
      ...STORED,
      favourites: ['dashboard:test.home.prices', 'dashboard:test.home.gone'],
    };
    const saveUserSettings = vi.fn(
      (_org: string, _bucket: string, settings: UserSettingsJson) =>
        new Promise<undefined>((resolve) =>
          finish.push(() => {
            stored = settings;
            resolve(undefined);
          })
        )
    );
    await render({ getUserSettings: async () => stored, saveUserSettings });
    const { mutations } = hooks;

    await act(async () => {
      void mutations.toggleFavoriteBrick('_private/times21');
      void mutations.dropFavoriteDashboards(
        (favorite) => favorite !== 'dashboard:test.home.gone'
      );
    });
    await settle(() => expect(saveUserSettings).toHaveBeenCalledTimes(1));
    act(() => finish[0]!());
    await settle(() => expect(saveUserSettings).toHaveBeenCalledTimes(2));
    act(() => finish[1]!());

    await settle(() =>
      expect(hooks.settings.data).toEqual({
        ...LOADED,
        favoriteBricks: ['_private/times21'],
      })
    );
    expect(saveUserSettings).toHaveBeenLastCalledWith('test', 'home', {
      ...STORED,
      siteAppearance: {
        ...STORED.siteAppearance,
        styles: {
          ...STORED.siteAppearance!.styles,
          favoriteBricks: ['_private/times21'],
        },
      },
    });
  });

  it('keeps a star when a read of the settings that left before its save comes back after it', async () => {
    let stored: UserSettingsJson = STORED;
    // The second read waits until the test lets it answer, with the settings as they were then
    let answer: (() => void) | undefined;
    const getUserSettings = vi.fn(async () => {
      const read = stored;
      if (getUserSettings.mock.calls.length === 2) {
        await new Promise<void>((resolve) => (answer = resolve));
      }
      return read;
    });
    const saveUserSettings = vi.fn(
      async (_org: string, _bucket: string, settings: UserSettingsJson) => {
        stored = settings;
      }
    );
    await render({ getUserSettings, saveUserSettings });

    let refetched: Promise<unknown> | undefined;
    act(() => {
      refetched = hooks.settings.refetch();
    });
    await settle(() => expect(answer).toBeDefined());
    await act(() => hooks.mutations.toggleFavoriteBrick('_private/times21'));
    await settle(() => expect(saveUserSettings).toHaveBeenCalledTimes(1));
    await act(async () => {
      answer!();
      await refetched;
    });

    await settle(() =>
      expect(hooks.settings.data?.favoriteBricks).toEqual(['_private/times21'])
    );
  });

  it('saves each change through the same port', async () => {
    const saveUserSettings = vi.fn(async () => undefined);
    await render({ getUserSettings: async () => STORED, saveUserSettings });

    await act(() => hooks.mutations.setSpotlightResults('global'));
    await settle(() =>
      expect(hooks.settings.data?.spotlightResults).toBe('global')
    );

    // The stored Run on Save, which nothing sets or uses now, is kept as it was
    expect(saveUserSettings).toHaveBeenCalledWith('test', 'home', {
      ...STORED,
      siteAppearance: {
        ...STORED.siteAppearance,
        styles: {
          spotlightResults: 'global',
          functionPage: { runOnSave: true },
        },
      },
    });
  });

  it("saves the workspace's library, and none once it's the default again", async () => {
    const saveUserSettings = vi.fn(async () => undefined);
    await render({ getUserSettings: async () => STORED, saveUserSettings });

    await act(() => hooks.mutations.setWorkspaceLibrary('research'));
    await settle(() =>
      expect(hooks.settings.data?.workspaceLibrary).toBe('research')
    );
    expect(saveUserSettings).toHaveBeenLastCalledWith('test', 'home', {
      ...STORED,
      siteAppearance: {
        ...STORED.siteAppearance,
        styles: {
          ...STORED.siteAppearance!.styles,
          workspaceLibrary: 'research',
        },
      },
    });

    await act(() => hooks.mutations.setWorkspaceLibrary(undefined));
    await settle(() =>
      expect(hooks.settings.data).not.toHaveProperty('workspaceLibrary')
    );
    expect(saveUserSettings).toHaveBeenLastCalledWith('test', 'home', STORED);
  });

  it("adds and removes a dagboard whose results are kept, and saves none once there's none", async () => {
    const repository = storedIn(STORED);
    const { saveUserSettings } = repository;
    await render(repository);
    const kept = () => hooks.settings.data?.committedResults;

    await act(() => hooks.mutations.setResultsCommitted('prices', true));
    await settle(() => expect(kept()).toEqual(['prices']));
    await act(() => hooks.mutations.setResultsCommitted('rates', true));
    await settle(() => expect(kept()).toEqual(['prices', 'rates']));
    expect(saveUserSettings).toHaveBeenLastCalledWith('test', 'home', {
      ...STORED,
      siteAppearance: {
        ...STORED.siteAppearance,
        styles: {
          ...STORED.siteAppearance!.styles,
          committedResults: ['prices', 'rates'],
        },
      },
    });

    await act(() => hooks.mutations.setResultsCommitted('rates', false));
    await settle(() => expect(kept()).toEqual(['prices']));
    await act(() => hooks.mutations.setResultsCommitted('prices', false));
    await settle(() =>
      expect(hooks.settings.data).not.toHaveProperty('committedResults')
    );
    expect(saveUserSettings).toHaveBeenLastCalledWith('test', 'home', STORED);
  });

  it("saves nothing when a dagboard's results are kept already, or weren't, as for a deleted dagboard's", async () => {
    const repository = storedIn({
      ...STORED,
      siteAppearance: {
        ...STORED.siteAppearance,
        styles: {
          ...STORED.siteAppearance!.styles,
          committedResults: ['prices', 'rates'],
        },
      },
    });
    const { saveUserSettings } = repository;
    await render(repository);
    const kept = () => hooks.settings.data?.committedResults;

    await act(() => hooks.mutations.setResultsCommitted('prices', true));
    await act(() => hooks.mutations.setResultsCommitted('gone', false));
    // The saves go in turn, so the ones before this have had theirs
    await act(() => hooks.mutations.setResultsCommitted('rates', false));
    await settle(() => expect(kept()).toEqual(['prices']));

    expect(saveUserSettings).toHaveBeenCalledTimes(1);
  });

  it("saves the repo's URL, and none once it's cleared", async () => {
    const saveUserSettings = vi.fn(async () => undefined);
    await render({ getUserSettings: async () => STORED, saveUserSettings });

    await act(() =>
      hooks.mutations.setGitRemote('git@github.com:ada/dagboards.git')
    );
    await settle(() =>
      expect(hooks.settings.data?.gitRemote).toBe(
        'git@github.com:ada/dagboards.git'
      )
    );
    expect(saveUserSettings).toHaveBeenLastCalledWith('test', 'home', {
      ...STORED,
      siteAppearance: {
        ...STORED.siteAppearance,
        styles: {
          ...STORED.siteAppearance!.styles,
          gitRemote: 'git@github.com:ada/dagboards.git',
        },
      },
    });

    await act(() => hooks.mutations.setGitRemote(undefined));
    await settle(() =>
      expect(hooks.settings.data).not.toHaveProperty('gitRemote')
    );
    expect(saveUserSettings).toHaveBeenLastCalledWith('test', 'home', STORED);
  });
});

describe('two tabs', () => {
  // A tab: its own cache, as each page has, over the one repository
  type Tab = {
    client: QueryClient;
    root: Root;
    hooks?: {
      settings: UseQueryResult<UserSettings, Error>;
      mutations: ReturnType<typeof useUserSettingsMutations>;
    };
  };

  function TabProbe({ tab }: { tab: Tab }) {
    tab.hooks = {
      settings: useUserSettings(),
      mutations: useUserSettingsMutations(),
    };
    return null;
  }

  async function openTabs(
    settingsRepository: Partial<SettingsRepository>
  ): Promise<Tab[]> {
    const tabs: Tab[] = [0, 1].map(() => ({
      client: new QueryClient({
        defaultOptions: { queries: { staleTime: 5 * 60 * 1000 } },
      }),
      root: createRoot(document.createElement('div')),
    }));
    for (const tab of tabs) {
      await act(async () =>
        tab.root.render(
          <QueryClientProvider client={tab.client}>
            <TenantProvider scope={SCOPE}>
              <BackendProvider backend={fakeBackend({ settingsRepository })}>
                <TabProbe tab={tab} />
              </BackendProvider>
            </TenantProvider>
          </QueryClientProvider>
        )
      );
      await settle(() => expect(tab.hooks?.settings.isFetched).toBe(true));
    }
    return tabs;
  }

  let tabs: Tab[] = [];
  afterEach(() => {
    for (const tab of tabs) {
      act(() => tab.root.unmount());
      tab.client.clear();
    }
    tabs = [];
  });

  it("keeps each tab's change, saving each over the settings as they are stored", async () => {
    const repository = storedIn(STORED);
    tabs = await openTabs(repository);
    const [a, b] = tabs as [Tab, Tab];

    // Tab A picks Dark, then tab B, which loaded the settings before, stars a brick and a dagboard
    await act(() => a.hooks!.mutations.setColorScheme('dark'));
    await settle(() =>
      expect(a.hooks!.settings.data?.colorScheme).toBe('dark')
    );
    await act(() => b.hooks!.mutations.toggleFavoriteBrick('_private/times21'));
    await settle(() =>
      expect(b.hooks!.settings.data?.favoriteBricks).toEqual([
        '_private/times21',
      ])
    );
    await act(() =>
      b.hooks!.mutations.toggleFavoriteDashboard('test', 'rates', 'home')
    );
    await settle(() =>
      expect(repository.saveUserSettings).toHaveBeenCalledTimes(3)
    );

    expect(repository.saveUserSettings).toHaveBeenLastCalledWith(
      'test',
      'home',
      {
        favourites: ['dashboard:test.home.prices', 'dashboard:test.home.rates'],
        siteAppearance: {
          ...STORED.siteAppearance,
          colorScheme: 'dark',
          styles: {
            ...STORED.siteAppearance!.styles,
            favoriteBricks: ['_private/times21'],
          },
        },
      }
    );
    // Tab B shows the scheme tab A picked, from the settings its save read
    await settle(() =>
      expect(b.hooks!.settings.data?.colorScheme).toBe('dark')
    );
  });

  it('reads the settings again when the page comes back to the front, to show what another tab saved', async () => {
    const repository = storedIn(STORED);
    tabs = await openTabs(repository);
    const [a, b] = tabs as [Tab, Tab];

    await act(() => b.hooks!.mutations.setResultsCommitted('prices', true));
    await settle(() =>
      expect(b.hooks!.settings.data?.committedResults).toEqual(['prices'])
    );
    expect(a.hooks!.settings.data).not.toHaveProperty('committedResults');

    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    await settle(() =>
      expect(a.hooks!.settings.data?.committedResults).toEqual(['prices'])
    );
    focusManager.setFocused(undefined);
  });

  it("changes the settings cached here where the stored ones can't be read", async () => {
    let fails = false;
    const repository = storedIn(STORED);
    const getUserSettings = vi.fn(() =>
      fails
        ? Promise.reject(new Error('offline'))
        : repository.getUserSettings()
    );
    tabs = await openTabs({ ...repository, getUserSettings });
    const [a] = tabs as [Tab];
    fails = true;

    await act(() => a.hooks!.mutations.setSpotlightResults('global'));
    await settle(() =>
      expect(repository.saveUserSettings).toHaveBeenCalledWith('test', 'home', {
        ...STORED,
        siteAppearance: {
          ...STORED.siteAppearance,
          styles: {
            ...STORED.siteAppearance!.styles,
            spotlightResults: 'global',
          },
        },
      })
    );
  });
});

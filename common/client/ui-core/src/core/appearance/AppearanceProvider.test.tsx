// @vitest-environment jsdom
// jsdom provides the browser globals that React and local storage read.
import { act } from 'react';
import type { Backend, SettingsRepository } from '@microquant/api-core';
import type { AppearanceJson } from '@microquant/contracts/shared/settings';
import { QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MutationStoreState } from '../utils/createMutationStore.ts';
import { localStorageGetItem } from '../utils/localStorageAccess.ts';
import { BackendProvider } from '../backend/BackendProvider.tsx';
import { fakeBackend } from '../backend/fake-backend.ts';
import type { Scope } from '../tenant/scope.ts';
import { TenantProvider } from '../tenant/TenantProvider.tsx';
import { DEFAULT_USER_SETTINGS } from '../user-settings/hooks/useUserSettings.ts';
import { queryClient } from '../utils/queryClient.tsx';
import type { DefaultAppearance } from './Appearance.types.ts';
import { AppearanceProvider, useAppearanceStore } from './AppearanceProvider.tsx';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// A scope whose edition shows another org's appearance than the scope's org
const SCOPE: Scope = {
  org: 'acme',
  rootOrg: 'test',
  privateBucket: 'home',
  appearance: 'test',
  // unused here
  links: {} as Scope['links'],
};

const APPEARANCE: AppearanceJson = {
  styles: { name: 'Test', primaryColor: '#6aabaf' },
};

// An edition's appearance, with two settings
const DEFAULTS: DefaultAppearance = {
  fields: [
    {
      label: 'Name',
      name: 'name',
      type: 'str',
      container: 'scalar',
      validation: undefined,
      defaultValue: 'Edition',
      template: { 'branding.name': '$val' },
    },
    {
      label: 'Primary Color',
      name: 'primaryColor',
      type: 'color',
      container: 'scalar',
      validation: undefined,
      defaultValue: '#228be6',
      template: { 'theme.colors.customPrimary': 'normalColorPalette($val)' },
    },
  ],
  branding: {
    name: 'Edition',
    title: 'Edition',
    logo: { light: '/light.svg', dark: '/dark.svg' },
  },
};
const DEFAULT_VALUES = { name: 'Edition', primaryColor: '#228be6' };

let root: Root;
let settings: MutationStoreState<Record<string, unknown>> | undefined;

function SettingsProbe() {
  settings = useAppearanceStore((s) => s);
  return null;
}

function backendWith(settingsRepository: Partial<SettingsRepository>) {
  return fakeBackend({
    settingsRepository: {
      getUserSettings: async () => DEFAULT_USER_SETTINGS,
      ...settingsRepository,
    },
  });
}

// Renders the provider, and waits for its appearance to load
async function render(backend: Backend, scope = SCOPE) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <TenantProvider scope={scope}>
          <BackendProvider backend={backend}>
            <AppearanceProvider defaults={DEFAULTS}>
              <SettingsProbe />
            </AppearanceProvider>
          </BackendProvider>
        </TenantProvider>
      </QueryClientProvider>
    )
  );
  await settle(() => expect(settings).toBeDefined());
}

// Lets the fakes answer and React render, until the check passes
function settle(check: () => void) {
  return vi.waitFor(async () => {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    check();
  });
}

function storedAppearance() {
  return localStorageGetItem<Record<string, unknown> | null>('org-settings')
    ?.value;
}

beforeEach(() => {
  // the user settings converter reads the browser's color scheme
  window.matchMedia = vi.fn(
    (query: string) => ({ matches: false, media: query }) as MediaQueryList
  );
  localStorage.clear();
  root = createRoot(document.createElement('div'));
  settings = undefined;
});

afterEach(() => {
  act(() => root.unmount());
  queryClient.clear();
  vi.restoreAllMocks();
});

describe('AppearanceProvider', () => {
  it('loads the appearance of the org the scope names for it, and keeps it in local storage', async () => {
    const getAppearance = vi.fn(async () => APPEARANCE);

    await render(backendWith({ getAppearance }));

    expect(getAppearance).toHaveBeenCalledWith('test');
    expect(settings?.state).toEqual({ name: 'Test', primaryColor: '#6aabaf' });
    expect(storedAppearance()).toEqual(settings?.state);
  });

  it("loads the scope's org's appearance in an edition with one org", async () => {
    const getAppearance = vi.fn(async () => APPEARANCE);

    await render(backendWith({ getAppearance }), {
      ...SCOPE,
      appearance: undefined,
    });

    expect(getAppearance).toHaveBeenCalledWith('acme');
  });

  it("uses the edition's defaults when the org has no appearance", async () => {
    const notFound = new Response('{"code":5}', { status: 404 });

    await render(
      backendWith({ getAppearance: () => Promise.reject(notFound) })
    );

    expect(settings?.state).toEqual(DEFAULT_VALUES);
    expect(storedAppearance()).toBeNull();
  });

  it('loads the appearance again from a new backend', async () => {
    await render(backendWith({ getAppearance: async () => APPEARANCE }));
    const getAppearance = vi.fn(async () => ({ styles: { name: 'Other' } }));

    await render(backendWith({ getAppearance }));
    await settle(() => expect(settings?.state).toEqual({ name: 'Other' }));

    expect(getAppearance).toHaveBeenCalledWith('test');
  });

  it('saves the appearance', async () => {
    const saveAppearance = vi.fn(async () => undefined);
    await render(
      backendWith({ getAppearance: async () => APPEARANCE, saveAppearance })
    );

    act(() => settings!.update((s) => ({ ...s, name: 'Renamed' })));
    expect(settings?.isDirty).toBe(true);
    await act(() => settings!.save());

    const renamed = { name: 'Renamed', primaryColor: '#6aabaf' };
    expect(saveAppearance).toHaveBeenCalledWith('test', { styles: renamed });
    expect(settings?.state).toEqual(renamed);
    expect(settings?.isDirty).toBe(false);
    expect(storedAppearance()).toEqual(renamed);
  });

  it("deletes the appearance, so the edition's defaults apply", async () => {
    const deleteAppearance = vi.fn(async () => undefined);
    await render(
      backendWith({ getAppearance: async () => APPEARANCE, deleteAppearance })
    );

    await act(() => settings!.delete());

    expect(deleteAppearance).toHaveBeenCalledWith('test');
    expect(settings?.state).toEqual(DEFAULT_VALUES);
    expect(storedAppearance()).toBeNull();
  });
});

describe("AppearanceProvider, where the browser's storage is full", () => {
  // Every write the browser refuses, as it does once the site's storage is full
  const full = () =>
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException(
        'The quota has been exceeded.',
        'QuotaExceededError'
      );
    });

  it("loads the org's appearance all the same, rather than the edition's defaults", async () => {
    full();

    await render(backendWith({ getAppearance: async () => APPEARANCE }));

    await settle(() =>
      expect(settings?.state).toEqual({
        name: 'Test',
        primaryColor: '#6aabaf',
      })
    );
  });

  it('saves the appearance, and says it saved', async () => {
    const saveAppearance = vi.fn(async () => undefined);
    await render(
      backendWith({ getAppearance: async () => APPEARANCE, saveAppearance })
    );
    full();

    act(() => settings!.update((s) => ({ ...s, name: 'Renamed' })));
    await act(() => settings!.save());

    const renamed = { name: 'Renamed', primaryColor: '#6aabaf' };
    expect(saveAppearance).toHaveBeenCalledWith('test', { styles: renamed });
    expect(settings?.state).toEqual(renamed);
    expect(settings?.isDirty).toBe(false);
  });
});

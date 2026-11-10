// @vitest-environment jsdom
// The brick picker while the bricks' list can't be read: it says they didn't load, with Try
// again, rather than offer only a new brick as if there were none, and lists them once they load.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendProvider } from '../../../../core/backend/BackendProvider.tsx';
import { fakeBackend } from '../../../../core/backend/fake-backend.ts';
import type { Scope } from '../../../../core/tenant/scope.ts';
import { TenantProvider } from '../../../../core/tenant/TenantProvider.tsx';
import { queryClient } from '../../../../core/utils/queryClient.tsx';
import { FunctionSelection } from './Selection.tsx';

vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
  }),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const SCOPE: Scope = {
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

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  // jsdom has no media queries or resize observers, which Mantine's combobox reads
  window.matchMedia = vi.fn((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver = vi.fn(
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  ) as unknown as typeof ResizeObserver;
  // The reads fail at once here, where the app tries them again first
  queryClient.setQueryDefaults(['functions'], { retry: false });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  queryClient.clear();
  queryClient.setQueryDefaults(['functions'], {});
});

/** Renders the Logic Brick picker, whose bricks' list fails while `service.down` says so. */
async function renderPicker(service: { down: boolean }) {
  const backend = fakeBackend({
    functionCatalog: {
      list: async () => {
        if (service.down) {
          throw new Error('The service can’t be reached right now');
        }
        return { items: { 'mine/double': { doc: 'Doubles a number' } } };
      },
    },
    runtimeCatalog: { list: async () => [] },
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <TenantProvider scope={SCOPE}>
              <BackendProvider backend={backend}>
                <FunctionSelection onSelect={() => {}} />
              </BackendProvider>
            </TenantProvider>
          </MantineEmotionProvider>
        </MantineProvider>
      </QueryClientProvider>
    )
  );
}

const alert = () => container.querySelector('[role="alert"]');

describe('the brick picker, while the bricks can’t be read', () => {
  it("says they didn't load, with Try again, and lists them once they do", async () => {
    const service = { down: true };
    await renderPicker(service);
    await vi.waitFor(() =>
      expect(alert()?.textContent).toContain("The bricks didn't load")
    );

    service.down = false;
    await act(async () => {
      [...alert()!.querySelectorAll('button')]
        .find((it) => it.textContent === 'Try again')!
        .click();
    });
    await vi.waitFor(() => expect(alert()).toBeNull());
    expect(queryClient.getQueryData(['functions'])).toEqual({
      items: { 'mine/double': { doc: 'Doubles a number' } },
    });
  });

  it('says nothing of the kind once they load', async () => {
    await renderPicker({ down: false });
    await vi.waitFor(() =>
      expect(queryClient.getQueryData(['functions'])).toBeDefined()
    );
    expect(alert()).toBeNull();
  });
});

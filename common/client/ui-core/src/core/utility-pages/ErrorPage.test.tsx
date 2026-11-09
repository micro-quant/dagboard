// @vitest-environment jsdom
// The error page that takes a route's place when it fails: on the same path, as a page that
// throws as it draws, it says what failed and keeps the keyboard's focus, and Try again brings
// the page back.
import { act, forwardRef, useState } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PRIVATE_BUCKET, ROOT_ORG } from '@microquant/contracts/names';

import type { Scope } from '../tenant/scope.ts';
import { TenantProvider } from '../tenant/TenantProvider.tsx';
import ErrorPage from './ErrorPage.tsx';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
  }),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// The single-user edition's scope
const SCOPE: Scope = {
  org: ROOT_ORG,
  rootOrg: ROOT_ORG,
  privateBucket: PRIVATE_BUCKET,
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
// Whether the page throws as it draws, which a press of its button sets
let broken = false;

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
  // React logs the error a boundary catches
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  broken = false;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

// A page that throws as it draws once its button is pressed, as a page can after a user's action
function Page() {
  const [, redraw] = useState(0);
  if (broken) {
    throw new Error('The page broke');
  }
  return (
    <button
      type="button"
      onClick={() => {
        broken = true;
        redraw((n) => n + 1);
      }}
    >
      Break
    </button>
  );
}

async function renderPage() {
  const rootRoute = createRootRoute();
  const page = createRoute({
    path: '/page',
    getParentRoute: () => rootRoute,
    component: Page,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([page]),
    history: createMemoryHistory({ initialEntries: ['/page'] }),
    defaultErrorComponent: ErrorPage,
  });
  await act(async () => {
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <TenantProvider scope={SCOPE}>
            <RouterProvider router={router} />
          </TenantProvider>
        </MantineEmotionProvider>
      </MantineProvider>
    );
    await router.load();
  });
  return router;
}

const button = (label: string) =>
  [...container.querySelectorAll('button')].find(
    (it) => it.textContent === label
  );

describe('the error page', () => {
  it('takes the focus from the page that broke, on Try again, which says what failed', async () => {
    const router = await renderPage();
    const pageButton = button('Break')!;
    pageButton.focus();

    await act(async () => pageButton.click());

    expect(container.querySelector('h1')?.textContent).toBe(
      'Something went wrong'
    );
    expect(router.state.location.pathname).toBe('/page');
    const tryAgain = button('Try again')!;
    expect(document.activeElement).toBe(tryAgain);
    const described = tryAgain.getAttribute('aria-describedby')!;
    expect(document.getElementById(described)?.textContent).toBe(
      'Something went wrong. Reload the page, or contact support if it continues.'
    );
    // Home stays a way out
    expect(button('Go home')).toBeDefined();
  });

  it('brings the page back on Try again, once what broke it has passed', async () => {
    await renderPage();
    await act(async () => button('Break')!.click());
    expect(button('Break')).toBeUndefined();

    broken = false;
    await act(async () => button('Try again')!.click());

    expect(button('Break')).toBeDefined();
    expect(container.textContent).not.toContain('Something went wrong');
  });
});

// @vitest-environment jsdom
// A legal page of the shell's, as an edition that mounts it shows it, such as studio, since
// the single-user app's are the site's pages: Termly's document in a credentialless,
// sandboxed frame, where the page isn't cross-origin isolated or the browser has such frames, or a
// button that opens it on Termly, where neither, and the other documents under it, in the app.
// Another path under /legal/ is no page.
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { legalDocuments } from '@microquant/contracts/legal';
import { AppearanceContext } from '@microquant/ui-core/core/appearance/AppearanceProvider.tsx';
import type { DefaultAppearance } from '@microquant/ui-core/core/appearance/Appearance.types.ts';
import { ShellSlotsProvider } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from '@tanstack/react-router';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shellRoutes } from './shell-routes.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LEGAL = legalDocuments('mu');
const textOf = (element: Element | null | undefined) => element?.textContent?.trim();

let root: Root;
let container: HTMLElement;

beforeEach(() => {
  // Mantine reads the color scheme's media query, and its scroll area watches its size
  vi.stubGlobal('matchMedia', (media: string) => ({ matches: false, media, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  delete (HTMLIFrameElement.prototype as { credentialless?: boolean }).credentialless;
});

/** Gives this browser credentialless frames, as Chromium has, until the test ends. */
function withCredentiallessFrames() {
  Object.defineProperty(HTMLIFrameElement.prototype, 'credentialless', { configurable: true, get: () => false });
}

/** Makes the page cross-origin isolated, as the single-user app's is, until the test ends. */
function isolated() {
  vi.stubGlobal('crossOriginIsolated', true);
}

/**
 * The shell's routes at `path`, with the edition's legal documents, once the page shows, in the
 * edition named `edition`, if any.
 */
async function openAt(path: string, edition?: string) {
  const rootRoute = createRootRoute();
  const layout = createRoute({ id: '_layout', getParentRoute: () => rootRoute, component: Outlet });
  const router = createRouter({
    routeTree: rootRoute.addChildren([layout.addChildren(shellRoutes({ legal: LEGAL }).map((route) => route(layout)))]),
    history: createMemoryHistory({ initialEntries: [path] }),
    defaultNotFoundComponent: () => <h1>Page not found</h1>,
  });
  await act(async () => {
    const page = (
      <ShellSlotsProvider slots={{ learnMore: { legal: LEGAL } }}>
        <RouterProvider router={router} />
      </ShellSlotsProvider>
    );
    const appearance = { defaults: { branding: { name: edition } } as DefaultAppearance } as React.ContextType<typeof AppearanceContext>;
    root.render(
      <MantineProvider>
        {edition === undefined ? page : <AppearanceContext.Provider value={appearance}>{page}</AppearanceContext.Provider>}
      </MantineProvider>,
    );
    await router.load();
  });
  return router;
}

/** The element that matches `selector`, and has the text `text`, once it shows. */
const find = <E extends Element = HTMLElement>(selector: string, text?: string) =>
  vi.waitFor(
    async () => {
      await act(() => new Promise((resolve) => setTimeout(resolve)));
      const found = [...document.querySelectorAll<E>(selector)].find((element) => text === undefined || textOf(element) === text);
      expect(found, selector).toBeDefined();
      return found!;
    },
    { interval: 20 },
  );

/** The links of the page's Legal list: their text and their address. */
const legalLinks = () => [...document.querySelectorAll('article nav[aria-label="Legal"] a')].map((link) => [textOf(link), link.getAttribute('href')]);

describe('a legal page', () => {
  it("frames Termly's document, credentialless and sandboxed, with the other documents under it, in the app", async () => {
    withCredentiallessFrames();
    const [first, ...others] = LEGAL;
    const router = await openAt(`/legal/${first!.path}`);
    await find('#legal-title', first!.title);
    const frame = await find<HTMLIFrameElement>('[data-testid="legal-frame"]');
    expect(frame.getAttribute('src')).toBe(first!.document);
    expect(frame.title).toBe(first!.title);
    expect(frame.hasAttribute('credentialless')).toBe(true);
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox');
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
    // A link that opens it, in case it doesn't show
    const open = await find('article a', 'open it on Termly');
    expect(open.getAttribute('href')).toBe(first!.document);
    expect(open.getAttribute('target')).toBe('_blank');
    expect(document.querySelector('[data-testid="legal-link"]')).toBeNull();
    // The other documents, in the app
    expect(legalLinks()).toEqual(others.map(({ path, title }) => [title, `/legal/${path}`]));
    await act(async () => (await find('article nav a', others[0]!.title)).click());
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(`/legal/${others[0]!.path}`));
    await find('#legal-title', others[0]!.title);
  });

  it("has a button that opens Termly's document, and no frame, on an isolated page in a browser without credentialless frames", async () => {
    isolated();
    const legal = LEGAL[1]!;
    await openAt(`/legal/${legal.path}`);
    const fallback = await find('[data-testid="legal-link"]');
    expect(textOf(fallback)).toContain(`This browser can't show the ${legal.title} inside the app.`);
    const button = fallback.querySelector('a')!;
    expect(textOf(button)).toBe('Open it on Termly');
    expect(button.getAttribute('href')).toBe(legal.document);
    expect(button.getAttribute('target')).toBe('_blank');
    expect(document.querySelector('iframe')).toBeNull();
  });

  it("frames Termly's document on an isolated page in a browser with credentialless frames", async () => {
    isolated();
    withCredentiallessFrames();
    await openAt(`/legal/${LEGAL[0]!.path}`);
    const frame = await find<HTMLIFrameElement>('[data-testid="legal-frame"]');
    expect(frame.hasAttribute('credentialless')).toBe(true);
    expect(document.querySelector('[data-testid="legal-link"]')).toBeNull();
  });

  it("frames Termly's document on a page that isn't isolated, in a browser without credentialless frames too", async () => {
    const legal = LEGAL[2]!;
    await openAt(`/legal/${legal.path}`);
    const frame = await find<HTMLIFrameElement>('[data-testid="legal-frame"]');
    expect(frame.getAttribute('src')).toBe(legal.document);
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox');
    expect(document.querySelector('[data-testid="legal-link"]')).toBeNull();
  });

  it('says that the edition is a microQuant product, unless it is named microQuant', async () => {
    const legal = LEGAL[0]!;
    const lead = async () => textOf((await find('#legal-title', legal.title)).closest('article')?.querySelector('p'));

    await openAt(`/legal/${legal.path}`, 'Acme Studio');
    expect(await lead()).toBe(`Acme Studio is a microQuant product. This is microQuant's ${legal.title}, kept in Termly.`);
    act(() => root.unmount());
    root = createRoot(container);

    await openAt(`/legal/${legal.path}`, 'microQuant');
    expect(await lead()).toBe(`The app is a microQuant product. This is microQuant's ${legal.title}, kept in Termly.`);
  });

  it('is no page for a path that names no document', async () => {
    await openAt('/legal/refunds');
    await find('h1', 'Page not found');
    expect(document.querySelector('#legal-title')).toBeNull();
  });
});

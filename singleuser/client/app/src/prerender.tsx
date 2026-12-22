// The first visit's home as the app renders it, for the build to put into index.html
// (vite/prerender-home.ts): the app's own providers and router at its home, as main.tsx starts
// them, over the monoserver's router in the same thread, with a new, empty workspace in IndexedDB,
// which the build's renderer gives as a fake one. build/prerender-home.ts loads it into jsdom with
// Vite, so it runs no worker and fetches the app's files from the build. It waits for the welcome,
// with its samples, and gives its markup, which holds the styles Mantine puts beside it, without the
// tests' ids; the styles Emotion puts in the head are the renderer's to read.
import { createRoot } from 'react-dom/client';
import { withPreviews } from '@microquant/app-shell/home/previews.ts';
import { createWorkerBackend } from '@microquant/backend-worker';
import { serve } from '@microquant/contracts/rpc';
import { createRouter } from '@microquant/monoserver/router';
import { ObjectStore } from '@microquant/monoserver/store';
import { SAMPLES } from '@microquant/samples';
import { createMemoryHistory } from '@tanstack/react-router';
import { AppProviders } from './AppProviders.tsx';
import { npmSourcesOn } from './flags.ts';
import { HOME_SEGMENT } from './home-path.ts';
import { PRERENDER } from './prerendering.ts';
import { createAppRouter } from './router.tsx';
import { welcomeSamples } from './samples.ts';

/** How long the welcome may take to show, in ms. */
const SHOWS_WITHIN = 30_000;

/** The welcome's samples, in its one row. */
const ROW = welcomeSamples(SAMPLES, 4).length;

/** Whether `page` shows the welcome as a first visit ends up with it: its headline, its samples' row, and nothing still loading. */
function welcomeShown(page: Element): boolean {
  return (
    page.querySelector('main h1') !== null &&
    page.querySelectorAll('[data-testid="sample-tile"]').length === ROW &&
    page.querySelector('.mantine-Skeleton-root[data-visible="true"]') === null
  );
}

/**
 * The markup of the page in `container`, as index.html's copy holds it: without the tests' ids, which
 * the app's own page has, without the prompt's file field, since files picked there couldn't move to
 * the app's prompt, with its buttons disabled, as they do nothing until the app takes over, though
 * they look as the app's do, and with the prompt's suggestion marked, which hides once the visitor
 * types. Its links and its prompt work.
 */
function asCopy(container: HTMLElement): string {
  const copy = container.cloneNode(true) as HTMLElement;
  for (const field of copy.querySelectorAll('input[type="file"]')) {
    field.remove();
  }
  for (const button of copy.querySelectorAll('button, [role="button"]')) {
    button.setAttribute('aria-disabled', 'true');
  }
  copy.querySelector('[data-testid="prompt-suggestion"]')?.setAttribute('data-prerendered-suggestion', '');
  for (const element of copy.querySelectorAll('[data-testid]')) {
    element.removeAttribute('data-testid');
  }
  return copy.innerHTML;
}

/**
 * Renders the app at its home on a new, empty workspace, whose store is in `indexedDB`, into
 * `container`, and resolves with its markup once the welcome shows. The page is unmounted and its
 * monoserver closed after.
 */
export async function renderFirstVisitHome(container: HTMLElement, indexedDB: IDBFactory): Promise<string> {
  PRERENDER.active = true;
  const store = new ObjectStore({ indexedDB, persist: async () => true });
  const { port1, port2 } = new MessageChannel();
  const stop = serve(port2, createRouter({ store }));
  const backend = createWorkerBackend(port1, { packageSources: npmSourcesOn() });
  const app = withPreviews(backend);
  const router = createAppRouter({ backend: app, history: createMemoryHistory({ initialEntries: [`${import.meta.env.BASE_URL}${HOME_SEGMENT}`] }) });
  const root = createRoot(container);
  try {
    root.render(<AppProviders backend={app} router={router} />);
    const started = Date.now();
    while (!welcomeShown(container)) {
      if (Date.now() - started > SHOWS_WITHIN) {
        throw new Error(`The first visit's home didn't show within ${SHOWS_WITHIN / 1000} s: ${container.textContent?.slice(0, 500)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    // What the page does once it shows, such as the effects that measure it
    await new Promise((resolve) => setTimeout(resolve, 200));
    return asCopy(container);
  } finally {
    root.unmount();
    backend.close();
    stop();
    port2.close();
    store.close();
  }
}

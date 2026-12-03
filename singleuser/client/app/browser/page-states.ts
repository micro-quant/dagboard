// What each page of a test that failed shows: its address, what the run indicator reads, whether the
// dagboard marked its compute finished, the tips and the first app's guide on screen, any open modal,
// whether the notifications' root is mounted, and what has the focus. The browser tests log it for a
// failed test, beside the workers' states, since CI's traces may be out of reach.
// Together they tell apart why an awaited overlay never showed. A tip set starts only once the
// dagboard's first compute has ended and no modal is open, and the tips' host loads in the same
// Suspense boundary as the notifications: a page with no notifications' root never loaded that
// boundary's chunks, so no tip could show on it.
// The focus tells where a key a test pressed went, when an awaited element never took it: the body,
// once a focused element left the page, or an editor, a tip or a dialog that took it.
// A page whose main thread hangs doesn't answer, so each page has 5 s to say it.
import type { Page } from 'playwright';

const ANSWER_MS = 5_000;

/** What a page shows, as read inside it. */
export interface PageState {
  url: string;
  run: string | null;
  finished: boolean;
  tips: (string | null)[];
  firstApp: string[];
  modals: string[];
  notifications: boolean;
  focused: string;
}

/** What the page shows, read inside it, so it names only the DOM's own types. */
export function readState(): PageState {
  const all = (selector: string): Element[] => [...document.querySelectorAll(selector)];
  const short = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  // An element by its tag, its accessible name or test hook where it has one, else a button's or a
  // link's text, which tells apart the buttons of a tip or a dialog, and the overlay or editor it's in
  const describe = (element: Element | null): string => {
    if (element === null || element === document.body) {
      return 'body';
    }
    const named = element.getAttribute('aria-label') ?? element.getAttribute('data-tour') ?? element.getAttribute('data-testid');
    const name = named ?? (element.matches('button, a, [role="button"]') ? short(element.textContent) || null : null);
    const inside = element.closest('[data-tip-set]') ? 'a tip' : element.closest('.monaco-editor') ? 'the code editor' : element.closest('[role="dialog"]') ? 'a dialog' : null;
    return [element.tagName.toLowerCase(), name && `"${short(name)}"`, inside && `in ${inside}`].filter(Boolean).join(' ');
  };
  return {
    url: location.href,
    run: document.querySelector('[data-tour="dagboard-run-indicator"]')?.textContent ?? null,
    finished: document.querySelector('#finished-computing') !== null,
    tips: all('[data-tip-set]').map((tip) => tip.getAttribute('data-tip-set')),
    firstApp: all('[data-first-app]').map((guide) => `${guide.getAttribute('data-first-app')} ${guide.getAttribute('data-first-app-step') ?? ''}`.trim()),
    // A modal by its title, where it names one, or else by the start of its text
    modals: all('.mantine-Modal-content').map((modal) => {
      const title = modal.getAttribute('aria-labelledby');
      return short((title && document.getElementById(title)?.textContent) || modal.textContent);
    }),
    notifications: document.querySelector('.mantine-Notifications-root') !== null,
    focused: describe(document.activeElement),
  };
}

/** Each of `pages` and what it shows, or why it doesn't say. */
export async function pageStates(pages: readonly Page[]): Promise<string> {
  const states = await Promise.all(pages.map((page, i) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<string>((resolve) => {
      timer = setTimeout(() => resolve(`page ${i + 1} (${page.url()}): no answer in ${ANSWER_MS / 1000} s`), ANSWER_MS);
    });
    const state = page
      .evaluate(readState)
      .then((s) => `page ${i + 1}: ${JSON.stringify(s)}`)
      .catch((err: unknown) => `page ${i + 1} (${page.url()}): ${(err instanceof Error ? err.message : String(err)).split('\n')[0]}`);
    return Promise.race([state, late]).finally(() => clearTimeout(timer));
  }));
  return states.length === 0 ? 'no pages' : states.join('; ');
}

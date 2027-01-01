// @vitest-environment jsdom
// The landing page's scripts: which devices its inline script sends to the app, on fake pages, and
// the hero's prompt, which hands its text to the app. site.test.ts checks the built page.
import { readHandOff } from '@microquant/contracts/handoff';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RETURNING_KEY } from '../../client/app/src/home-path.ts';
import { promptUrl, startPrompt } from '../src/landing/landing.ts';
import { RETURNING_SCRIPT } from '../vite/landing.ts';

const ORIGIN = 'https://dagboard.ai';

interface Visit {
  /** The address after the origin. */
  at?: string;
  referrer?: string;
  opened?: boolean;
  controlled?: boolean;
  /** Whether the browser refuses the page its storage. */
  blocked?: boolean;
  /** The history entry's state, as Back or a reload gives it back. */
  state?: unknown;
  /** Gets the address and the state that the script leaves in the history entry. */
  entry?: (address: string, state: unknown) => void;
}

/** Runs the inline script as the page at `at` does, and gives where it goes, or undefined when it stays. */
function visit({ at = '/', referrer = '', opened = false, controlled = false, blocked = false, state = null, entry }: Visit): string | undefined {
  const url = new URL(at, ORIGIN);
  let gone: string | undefined;
  const root = { hidden: false };
  const history = {
    state,
    replaceState(next: unknown, _: string, address: string) {
      history.state = next;
      url.hash = '';
      entry?.(address, next);
    },
  };
  new Function('location', 'document', 'navigator', 'localStorage', 'history', RETURNING_SCRIPT)(
    {
      origin: url.origin,
      pathname: url.pathname,
      search: url.search,
      get hash() {
        return url.hash;
      },
      replace: (to: string) => void (gone = to),
    },
    { referrer, documentElement: root },
    { serviceWorker: { controller: controlled ? {} : null } },
    {
      getItem(key: string) {
        if (blocked) throw new Error('SecurityError');
        return opened && key === RETURNING_KEY ? '1' : null;
      },
    },
    history,
  );
  // It hides the landing page exactly when it leaves it
  expect(root.hidden).toBe(gone !== undefined);
  return gone;
}

describe('the returning script', () => {
  it('leaves a new visitor on the landing page', () => {
    expect(visit({})).toBeUndefined();
    expect(visit({ referrer: 'https://www.google.com/' })).toBeUndefined();
    expect(visit({ blocked: true })).toBeUndefined();
  });

  it('sends a device that has opened the app to its home, with the query', () => {
    expect(visit({ opened: true })).toBe('/~');
    expect(visit({ opened: true, at: '/?utm_campaign=x', referrer: 'https://www.google.com/' })).toBe('/~?utm_campaign=x');
    // One whose app came before the key: its Service Worker controls the page
    expect(visit({ controlled: true })).toBe('/~');
    expect(visit({ controlled: true, blocked: true })).toBe('/~');
  });

  it("keeps it on the landing page when a page of the site or the app leads there, or the address names a section", () => {
    expect(visit({ opened: true, referrer: `${ORIGIN}/~` })).toBeUndefined();
    expect(visit({ opened: true, at: '/#features' })).toBeUndefined();
    // Another host whose name only starts the same isn't the site
    expect(visit({ opened: true, referrer: `${ORIGIN}.example/` })).toBe('/~');
  });

  it("keeps it on the landing page from the app's and the site's own links, with no referrer, and takes their fragment out of the address", () => {
    const entries: [string, unknown][] = [];
    const entry = (address: string, state: unknown) => void entries.push([address, state]);
    expect(visit({ opened: true, controlled: true, at: '/#top', entry })).toBeUndefined();
    expect(visit({ opened: true, at: '/?utm_campaign=x#top', entry })).toBeUndefined();
    expect(entries).toEqual([['/', { website: true }], ['/?utm_campaign=x', { website: true }]]);
    // Back or a reload, whose entry kept the mark
    expect(visit({ opened: true, state: { website: true } })).toBeUndefined();
    // Another page's state isn't the mark
    expect(visit({ opened: true, state: { key: 'x' } })).toBe('/~');
  });

  it("always sends a link to the app's Settings to the app", () => {
    expect(visit({ at: '/?settings=ai' })).toBe('/~?settings=ai');
    expect(visit({ at: '/?ref=x&settings=ai', referrer: `${ORIGIN}/docs/` })).toBe('/~?ref=x&settings=ai');
    expect(visit({ at: '/?mysettings=ai' })).toBeUndefined();
  });
});

describe("the hero's prompt", () => {
  let form: HTMLFormElement;
  let go: ReturnType<typeof vi.fn<(url: string) => void>>;
  const field = () => form.querySelector('textarea')!;
  const button = () => form.querySelector('button')!;
  const type = (text: string) => {
    field().value = text;
    field().dispatchEvent(new Event('input'));
  };
  const press = (init: KeyboardEventInit) => field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true, ...init }));

  beforeEach(() => {
    document.body.innerHTML = '<form><textarea></textarea><button type="submit"></button></form>';
    form = document.querySelector('form')!;
    go = vi.fn();
    startPrompt(form, go);
  });

  it('takes its text to the app, as a draft for the visitor to send', () => {
    const url = new URL(promptUrl('Sales & costs, by region?'), ORIGIN);
    expect(url.pathname).toBe('/new');
    expect(readHandOff(url.hash)).toEqual({ prompt: 'Sales & costs, by region?', draft: true });
  });

  it('goes with its button or Enter', () => {
    type('  Weekly sales ');
    button().click();
    expect(press({})).toBe(false);
    expect(go.mock.calls).toEqual([[promptUrl('Weekly sales')], [promptUrl('Weekly sales')]]);
  });

  it('goes nowhere without text, and has its button off', () => {
    expect(button().disabled).toBe(true);
    type('   ');
    expect(button().disabled).toBe(true);
    press({});
    expect(go).not.toHaveBeenCalled();
    type('x');
    expect(button().disabled).toBe(false);
  });

  it('keeps Shift+Enter for a new line, and an input method\'s Enter for its composition', () => {
    type('x');
    expect(press({ shiftKey: true })).toBe(true);
    expect(press({ isComposing: true })).toBe(true);
    expect(press({ keyCode: 229 })).toBe(true);
    expect(go).not.toHaveBeenCalled();
  });
});

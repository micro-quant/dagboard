// @vitest-environment jsdom
// What a failed test's pages show (browser/page-states.ts): each page's address, run indicator,
// finished compute, tips, first app's guide, modals, notifications' root and focus, or that it threw, or
// that it answered nothing within 5 s, as a page whose main thread hangs doesn't.
import type { Page } from 'playwright';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pageStates, readState } from '../browser/page-states.ts';

// A page at `url` whose evaluate() answers as `evaluate` does
const pageOf = (url: string, evaluate: () => Promise<unknown>): Page => ({ url: () => url, evaluate }) as unknown as Page;

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('readState', () => {
  it("reads the run indicator, the finished compute, the tips, the guide, the modals and the notifications' root", () => {
    document.body.innerHTML = `
      <span data-tour="dagboard-run-indicator">Computed</span>
      <div id="finished-computing"></div>
      <div role="dialog" data-tip-set="dagboard-edit">Tip</div>
      <div data-first-app="step" data-first-app-step="2">Guide</div>
      <section class="mantine-Modal-content" aria-labelledby="title"><h2 id="title">Make an app</h2><p>Long text</p></section>
      <section class="mantine-Modal-content"><p>A modal
        with no title</p></section>
      <div class="mantine-Notifications-root"></div>`;
    document.querySelector<HTMLElement>('[data-tip-set]')!.innerHTML = '<button aria-label="Next">Next</button>';
    document.querySelector<HTMLButtonElement>('[data-tip-set] button')!.focus();
    expect(readState()).toEqual({
      url: location.href,
      run: 'Computed',
      finished: true,
      tips: ['dagboard-edit'],
      firstApp: ['step 2'],
      modals: ['Make an app', 'A modal with no title'],
      notifications: true,
      focused: 'button "Next" in a tip',
    });
  });

  it("names a focused button without a label by its text, and anything else by its tag alone", () => {
    document.body.innerHTML = `
      <div role="dialog" data-first-app="offer"><button>Not
        now</button><button>Start</button></div>
      <div tabindex="-1" id="region">Some text</div>`;
    document.querySelector<HTMLButtonElement>('[data-first-app] button')!.focus();
    expect(readState().focused).toBe('button "Not now" in a dialog');
    document.querySelector<HTMLElement>('#region')!.focus();
    expect(readState().focused).toBe('div');
  });

  it('says what a page without them lacks', () => {
    expect(readState()).toEqual({ url: location.href, run: null, finished: false, tips: [], firstApp: [], modals: [], notifications: false, focused: 'body' });
  });
});

describe('pageStates', () => {
  it("gives each page's state, or that it threw, or answered nothing within 5 s", async () => {
    vi.useFakeTimers();
    const states = pageStates([
      pageOf('http://127.0.0.1/a', async () => ({ url: 'http://127.0.0.1/a', finished: true })),
      pageOf('http://127.0.0.1/b', () => new Promise(() => {})),
      pageOf('http://127.0.0.1/c', async () => {
        throw new Error('page.evaluate: Target page, context or browser has been closed\nCall log: ...');
      }),
    ]);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(states).resolves.toBe(
      'page 1: {"url":"http://127.0.0.1/a","finished":true}; page 2 (http://127.0.0.1/b): no answer in 5 s; ' +
        'page 3 (http://127.0.0.1/c): page.evaluate: Target page, context or browser has been closed',
    );
  });

  it('says so where there are no pages', async () => {
    await expect(pageStates([])).resolves.toBe('no pages');
  });
});

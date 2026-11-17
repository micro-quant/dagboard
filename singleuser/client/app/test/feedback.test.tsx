// @vitest-environment jsdom
// The question "What did you build?": the visits counted in localStorage, a visit being a page load
// 30 minutes after the one before it; its one showing, from the third visit and a minute into it;
// none in a frame, without a form, or where storage fails; and its answer, which goes only in the
// link that Share it opens, to the config's form or the public repo's Discussions.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { Notifications, notifications } from '@mantine/notifications';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ASK_AFTER_MS, countVisit, FEEDBACK_KEY, feedbackForm, feedbackLink, MAX_ANSWER, startFeedback, takeAsking, VISIT_GAP_MS, VISITS_KEY,
} from '../src/feedback.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const REPO = { githubUrl: 'https://github.com/example/repo' };
const DISCUSSIONS = 'https://github.com/example/repo/discussions/new?category=ideas';
const MINUTE = 60 * 1000;

/** A localStorage of its own. */
function memoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const items = new Map<string, string>();
  return { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => void items.set(key, value) };
}

const throwing = {
  getItem: () => {
    throw new DOMException('denied', 'SecurityError');
  },
  setItem: () => undefined,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the visits', () => {
  it('count a page load 30 minutes after the one before it as a new visit, and the loads between as the same', () => {
    const storage = memoryStorage();
    expect(countVisit(storage, 0)).toBe(1);
    expect(countVisit(storage, 10 * MINUTE)).toBe(1);
    // 30 minutes after the last load, not the first
    expect(countVisit(storage, 10 * MINUTE + VISIT_GAP_MS - 1)).toBe(1);
    expect(countVisit(storage, 10 * MINUTE + VISIT_GAP_MS - 1 + VISIT_GAP_MS)).toBe(2);
    expect(JSON.parse(storage.getItem(VISITS_KEY)!)).toEqual({ count: 2, last: 10 * MINUTE + 2 * VISIT_GAP_MS - 1 });
  });

  it('start afresh from a count they can not read, and count nothing where storage fails', () => {
    const storage = memoryStorage();
    storage.setItem(VISITS_KEY, '{"count":"many"}');
    expect(countVisit(storage, 0)).toBe(1);
    storage.setItem(VISITS_KEY, 'not json');
    expect(countVisit(storage, 0)).toBe(1);
    expect(countVisit(throwing, 0)).toBeUndefined();
    expect(countVisit(undefined, 0)).toBeUndefined();
  });
});

describe('the question', () => {
  it('shows once in a browser, which keeps that it showed, and not where storage fails', () => {
    const storage = memoryStorage();
    expect(takeAsking(storage, 0)).toBe(true);
    expect(storage.getItem(FEEDBACK_KEY)).not.toBeNull();
    expect(takeAsking(storage, 1)).toBe(false);
    expect(takeAsking(throwing, 0)).toBe(false);
    expect(takeAsking(undefined, 0)).toBe(false);
  });

  it("sends its answers to the config's form, or else the public repo's Discussions, or nowhere", () => {
    expect(feedbackForm(REPO)).toBe(DISCUSSIONS);
    expect(feedbackForm({ githubUrl: 'https://github.com/example/repo/' })).toBe(DISCUSSIONS);
    expect(feedbackForm({ ...REPO, feedbackUrl: 'https://github.com/example/repo/issues/new?labels=built' })).toBe('https://github.com/example/repo/issues/new?labels=built');
    expect(feedbackForm({})).toBeUndefined();
  });

  it("puts the answer, trimmed and cut to its length at most, in the link's text, with a title unless the form has one", () => {
    const link = new URL(feedbackLink(DISCUSSIONS, '  A dagboard of my runs & rides  '));
    expect(link.origin + link.pathname).toBe('https://github.com/example/repo/discussions/new');
    expect(Object.fromEntries(link.searchParams)).toEqual({ category: 'ideas', title: 'What I built with dagboard.ai', body: 'A dagboard of my runs & rides' });
    expect(new URL(feedbackLink('https://example.com/form?title=Mine', 'x')).searchParams.get('title')).toBe('Mine');
    expect(new URL(feedbackLink(DISCUSSIONS, 'y'.repeat(MAX_ANSWER + 50))).searchParams.get('body')).toHaveLength(MAX_ANSWER);
  });

  it('asks from the third visit, a minute into it, and never again', () => {
    const storage = memoryStorage();
    const show = vi.fn();
    const timers: [() => void, number][] = [];
    let now = 0;
    const visit = () => {
      startFeedback({ config: REPO, storage, now: () => now, show, framed: false, setTimeout: (run, ms) => timers.push([run, ms]) });
      now += VISIT_GAP_MS;
    };
    visit();
    visit();
    expect(timers).toEqual([]);
    visit();
    expect(timers.map(([, ms]) => ms)).toEqual([ASK_AFTER_MS]);
    expect(show).not.toHaveBeenCalled();
    timers[0]![0]();
    expect(show).toHaveBeenCalledExactlyOnceWith(DISCUSSIONS);

    // The fourth visit's timer finds it asked
    visit();
    timers[1]![0]();
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("never asks in a frame, such as the AI client's, without a form, or where storage fails", () => {
    const show = vi.fn();
    const later = vi.fn((run: () => void) => run());
    for (let i = 0; i < 3; i++) {
      startFeedback({ config: REPO, storage: memoryStorage(), now: () => i * VISIT_GAP_MS, show, framed: true, setTimeout: later });
    }
    const storage = memoryStorage();
    for (let i = 0; i < 3; i++) {
      startFeedback({ config: {}, storage, now: () => i * VISIT_GAP_MS, show, framed: false, setTimeout: later });
      startFeedback({ config: REPO, storage: throwing, now: () => i * VISIT_GAP_MS, show, framed: false, setTimeout: later });
    }
    expect(show).not.toHaveBeenCalled();
    expect(later).not.toHaveBeenCalled();
    expect(storage.getItem(VISITS_KEY)).toBeNull();
  });

  it('asks in the corner, and Share it opens the form with the answer in a new tab and closes it; Not now just closes it', async () => {
    // Mantine reads the color scheme
    vi.stubGlobal('matchMedia', (media: string) => ({ matches: false, media, addEventListener: () => {}, removeEventListener: () => {} }));
    const element = document.createElement('div');
    document.body.append(element);
    const root = createRoot(element);
    await act(async () => {
      root.render(<MantineProvider><Notifications /></MantineProvider>);
    });
    const storage = memoryStorage();
    storage.setItem(VISITS_KEY, JSON.stringify({ count: 2, last: 0 }));
    await act(async () => {
      startFeedback({ config: REPO, storage, now: () => VISIT_GAP_MS, framed: false, setTimeout: (run) => run() });
      // The notifications load lazily
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(document.body.textContent).toContain('What did you build?');
    const share = [...document.querySelectorAll('a')].find((link) => link.textContent === 'Share it')!;
    expect(share.target).toBe('_blank');
    expect(share.rel).toContain('noopener');

    // Nothing to share yet
    await act(async () => share.click());
    expect(document.body.textContent).toContain('What did you build?');

    const field = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="What did you build?"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Rides by weather');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(new URL(share.href).searchParams.get('body')).toBe('Rides by weather');
    share.addEventListener('click', (event) => event.preventDefault());
    await act(async () => {
      share.click();
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    expect(document.querySelector('textarea[aria-label="What did you build?"]')).toBeNull();

    act(() => notifications.clean());
    act(() => root.unmount());
    element.remove();
  });
});

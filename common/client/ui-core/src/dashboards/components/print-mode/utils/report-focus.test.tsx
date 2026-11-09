// @vitest-environment jsdom
// The focus checks run on a timer, which a component owns: it must stop as the component
// unmounts, or its next tick would read a document that a test's teardown has removed.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { keepFocusOnToolbar, useFocusChecks } from './report-focus.ts';

// React warns when act runs outside an environment that opts in to it
(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let keepFocus: ReturnType<typeof useFocusChecks>;

function Owner() {
  keepFocus = useFocusChecks();
  return null;
}

/** The toolbar's Share, which the check gives the focus to. */
function addShare() {
  const share = document.createElement('button');
  share.dataset.tour = 'dagboard-toolbar-share';
  document.body.append(share);
  return share;
}

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<Owner />));
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('focus checks owned by a component', () => {
  it('gives the focus that fell to the page to the control once it shows', () => {
    keepFocus(keepFocusOnToolbar);
    vi.advanceTimersByTime(500);
    const share = addShare();
    vi.advanceTimersByTime(100);

    expect(document.activeElement).toBe(share);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops after two seconds when no control takes the focus', () => {
    keepFocus(keepFocusOnToolbar);
    vi.advanceTimersByTime(2100);

    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops the checks still running as the component unmounts', () => {
    keepFocus(keepFocusOnToolbar);
    keepFocus(keepFocusOnToolbar);
    expect(vi.getTimerCount()).toBe(2);

    act(() => root.unmount());

    expect(vi.getTimerCount()).toBe(0);
    const share = addShare();
    vi.advanceTimersByTime(2100);
    expect(document.activeElement).not.toBe(share);
  });

  it("doesn't start a check asked for once the component has unmounted", () => {
    act(() => root.unmount());

    keepFocus(keepFocusOnToolbar);

    expect(vi.getTimerCount()).toBe(0);
  });
});

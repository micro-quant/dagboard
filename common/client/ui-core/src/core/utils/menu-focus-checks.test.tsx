// @vitest-environment jsdom
// The checks that give a lost focus a place run on a timer, which a component owns: it must stop
// as that component unmounts, or its next tick would read a document that a test's teardown has
// removed.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  FocusChecksOwner,
  keepFocusInPlace,
  refocusIfLost,
  useFocusChecks,
  useLastingFocusChecks,
  type KeepFocus,
} from './menu-focus.ts';

// React warns when act runs outside an environment that opts in to it
(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let keepFocus: KeepFocus;

function Owner() {
  keepFocus = useFocusChecks();
  return null;
}

/** A control the checks give the focus to, outside what React renders. */
function addButton(name: string) {
  const button = document.createElement('button');
  button.textContent = name;
  document.body.append(button);
  return button;
}

/** Focuses `control`, and runs the timers a focus starts in jsdom, so only the checks' are left. */
function focusOn(control: HTMLElement) {
  control.focus();
  vi.runOnlyPendingTimers();
}

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('refocusIfLost', () => {
  it('gives the focus that falls to the page to the first candidate that takes it', () => {
    const hidden = addButton('Hidden');
    hidden.disabled = true;
    const next = addButton('Next');
    refocusIfLost(() => [null, hidden, next]);
    vi.advanceTimersByTime(100);

    expect(document.activeElement).toBe(next);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops after a second while the focus is elsewhere', () => {
    const elsewhere = addButton('Elsewhere');
    focusOn(elsewhere);
    refocusIfLost(() => [addButton('Next')]);
    vi.advanceTimersByTime(1100);

    expect(vi.getTimerCount()).toBe(0);
    expect(document.activeElement).toBe(elsewhere);
  });

  it('gives the function that stops it', () => {
    const elsewhere = addButton('Elsewhere');
    focusOn(elsewhere);
    const stop = refocusIfLost(() => [addButton('Next')]);
    expect(vi.getTimerCount()).toBe(1);

    stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('keepFocusInPlace', () => {
  it('gives the focus to the next control once the one that had it goes', () => {
    const [, second, third] = ['A', 'B', 'C'].map((name) => {
      const one = addButton(name);
      one.dataset.control = '';
      return one;
    });
    focusOn(second!);
    keepFocusInPlace(second, '[data-control]');
    second!.remove();
    vi.advanceTimersByTime(100);

    expect(document.activeElement).toBe(third);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('starts nothing when the control is none of them', () => {
    const stop = keepFocusInPlace(addButton('Other'), '[data-control]');

    expect(vi.getTimerCount()).toBe(0);
    expect(stop).toBeTypeOf('function');
  });
});

describe('focus checks owned by a component', () => {
  it('gives the focus that fell to the page while the component is there', () => {
    act(() => root.render(<Owner />));
    const next = addButton('Next');
    keepFocus(() => refocusIfLost(() => [next]));
    vi.advanceTimersByTime(100);

    expect(document.activeElement).toBe(next);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears the pending check as the component unmounts', () => {
    act(() => root.render(<Owner />));
    const elsewhere = addButton('Elsewhere');
    focusOn(elsewhere);
    const next = addButton('Next');
    keepFocus(() => refocusIfLost(() => [next]));
    expect(vi.getTimerCount()).toBe(1);

    act(() => root.unmount());
    expect(vi.getTimerCount()).toBe(0);

    // The focus falls once the check has gone, and nothing moves it
    elsewhere.remove();
    vi.advanceTimersByTime(1100);
    expect(document.activeElement).toBe(document.body);
  });

  it("doesn't start a check asked for once the component has unmounted", () => {
    act(() => root.render(<Owner />));
    act(() => root.unmount());
    const check = vi.fn(() => () => {});
    keepFocus(check);

    expect(check).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('lasting focus checks', () => {
  let removeItem: () => void;

  /** A control whose click removes it, as a widget's Remove removes its ⋯ with the widget. */
  function Item() {
    const keep = useLastingFocusChecks();
    keepFocus = keep;
    return null;
  }

  function Page() {
    const [shown, setShown] = useState(true);
    removeItem = () => setShown(false);
    return shown ? <Item /> : null;
  }

  it('outlive the control that started them, under the page that owns them', () => {
    act(() =>
      root.render(
        <FocusChecksOwner>
          <Page />
        </FocusChecksOwner>
      )
    );
    const elsewhere = addButton('Elsewhere');
    focusOn(elsewhere);
    const next = addButton('Next');
    keepFocus(() => refocusIfLost(() => [next]));
    act(() => removeItem());
    expect(vi.getTimerCount()).toBe(1);

    elsewhere.remove();
    vi.advanceTimersByTime(100);
    expect(document.activeElement).toBe(next);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stop as the page that owns them unmounts', () => {
    act(() =>
      root.render(
        <FocusChecksOwner>
          <Page />
        </FocusChecksOwner>
      )
    );
    const elsewhere = addButton('Elsewhere');
    focusOn(elsewhere);
    keepFocus(() => refocusIfLost(() => [addButton('Next')]));
    expect(vi.getTimerCount()).toBe(1);

    act(() => root.unmount());
    expect(vi.getTimerCount()).toBe(0);
  });

  it("are the component's own outside a page that owns them", () => {
    act(() => root.render(<Page />));
    const elsewhere = addButton('Elsewhere');
    focusOn(elsewhere);
    keepFocus(() => refocusIfLost(() => [addButton('Next')]));
    expect(vi.getTimerCount()).toBe(1);

    act(() => removeItem());
    expect(vi.getTimerCount()).toBe(0);
  });
});

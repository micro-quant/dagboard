// @vitest-environment jsdom
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { FocusChecksOwner } from '../../../core/utils/menu-focus.ts';
import { GuidePopover } from './GuidePopover.tsx';
import { focusNextPopover } from './usePopoverFocus.ts';

beforeAll(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no matchMedia, which Mantine reads for the color scheme
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
});

let root: Root | undefined;
let host: HTMLElement | undefined;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  document.querySelector('[data-tour="probe"]')?.remove();
  document.querySelector('[data-tour="dagboard-toolbar-edit"]')?.remove();
});

// The control a popover points at, in the page
function addAnchor(): HTMLButtonElement {
  const anchor = document.createElement('button');
  anchor.dataset.tour = 'probe';
  anchor.textContent = '+';
  document.body.append(anchor);
  return anchor;
}

// A key pressed on what has the focus
const press = (key: string, shiftKey = false) =>
  act(() => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key, shiftKey, bubbles: true })
    );
  });

const buttonNamed = (name: string) =>
  [...document.querySelectorAll('button')].find(
    (button) => button.textContent === name
  )!;

// A click from the keyboard: the button has the focus as it acts
const choose = (name: string) =>
  act(() => {
    buttonNamed(name).focus();
    buttonNamed(name).click();
  });

// The offer, then a step in its place once Start is chosen, and nothing once Not now or End is:
// each a component of its own, as the tutorial's are
type Go = (to: 'step' | 'none') => void;

function Offer({ go }: { go: Go }) {
  return (
    <GuidePopover
      kind="offer"
      anchor="probe"
      title="Offer"
      text="An offer"
      actions={
        <>
          <button onClick={() => go('none')}>Not now</button>
          <button onClick={() => go('step')}>Start</button>
        </>
      }
    />
  );
}

function Step({ go }: { go: Go }) {
  return (
    <GuidePopover
      kind="step"
      anchor="probe"
      title="Step"
      text="A step"
      actions={
        <>
          <button onClick={() => go('none')}>End tutorial</button>
          <button>Skip step</button>
        </>
      }
    />
  );
}

function Tutorial() {
  const [at, setAt] = useState<'offer' | 'step' | 'none'>('offer');
  if (at === 'none') return null;
  return at === 'offer' ? <Offer go={setAt} /> : <Step go={setAt} />;
}

// The focus's return to the anchor outlives the popover that's gone, so, as on the dagboard's
// page, an owner that stays holds it
function showTutorial() {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <MantineProvider>
        <FocusChecksOwner>
          <Tutorial />
        </FocusChecksOwner>
      </MantineProvider>
    )
  );
}

// Past the wait for a popover in the place of one that's gone, and the focus's return
const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 300)));

function show(anchor?: string) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <MantineProvider>
        <GuidePopover
          kind="offer"
          anchor={anchor}
          title="A title"
          text="A text"
          actions={<button>Start</button>}
        />
      </MantineProvider>
    )
  );
  return document.querySelector<HTMLElement>('[data-first-app="offer"]')!;
}

describe("the first-app tutorial's popover", () => {
  // As with large text or wider spacing, which make it taller than the window
  it('is no taller than the window beside its anchor, and scrolls instead', () => {
    const anchor = document.createElement('div');
    anchor.dataset.tour = 'probe';
    document.body.append(anchor);
    const popover = show('probe');
    expect(popover.style.maxHeight).toBe('calc(100dvh - 32px)');
    expect(popover.style.overflowY).toBe('auto');
  });

  it("is no taller than the window above the page's foot, and scrolls instead", () => {
    const popover = show();
    expect(popover.style.bottom).toBe('24px');
    expect(popover.style.maxHeight).toBe('calc(100dvh - 40px)');
    expect(popover.style.overflowY).toBe('auto');
  });

  it('goes round its buttons with Tab, and on to its anchor from its last one, or back from its first', () => {
    const anchor = addAnchor();
    showTutorial();
    buttonNamed('Not now').focus();
    press('Tab');
    expect(document.activeElement).toBe(buttonNamed('Start'));
    press('Tab');
    expect(document.activeElement).toBe(anchor);

    buttonNamed('Not now').focus();
    press('Tab', true);
    expect(document.activeElement).toBe(anchor);
  });

  it("goes round its buttons with Tab when it has no anchor, at the page's foot", () => {
    show();
    buttonNamed('Start').focus();
    press('Tab');
    expect(document.activeElement).toBe(buttonNamed('Start'));
  });

  it('gives the focus to its anchor on Escape, and stays', () => {
    const anchor = addAnchor();
    showTutorial();
    buttonNamed('Start').focus();
    press('Escape');
    expect(document.activeElement).toBe(anchor);
    expect(document.querySelector('[data-first-app="offer"]')).not.toBeNull();
  });

  it('keeps the focus in the popover that takes the place of the one a button was chosen in', async () => {
    addAnchor();
    showTutorial();
    choose('Start');
    await settle();
    expect(document.querySelector('[data-first-app="step"]')).not.toBeNull();
    expect(document.activeElement).toBe(buttonNamed('Skip step'));
  });

  it('takes the focus as it shows, on its last button, where the tutorial was asked for from elsewhere', () => {
    addAnchor();
    focusNextPopover();
    show('probe');
    expect(document.activeElement).toBe(buttonNamed('Start'));
  });

  it("doesn't take the focus as it shows on its own", () => {
    addAnchor();
    show('probe');
    expect(document.activeElement).toBe(document.body);
  });

  it('gives the focus to its anchor once a button chosen in it ends it', async () => {
    const anchor = addAnchor();
    showTutorial();
    choose('Start');
    choose('End tutorial');
    await settle();
    expect(document.querySelector('[data-first-app]')).toBeNull();
    expect(document.activeElement).toBe(anchor);
  });

  // As its anchor's dialog slides into place as it opens, which the popover follows a moment later:
  // a click whose release fell off the button pressed would reach neither the button nor its field
  it("stays where it is while a press on it lasts, so the click lands on the button pressed, and follows its anchor once it's let go", async () => {
    const anchor = addAnchor();
    let top = 100;
    anchor.getBoundingClientRect = () => new DOMRect(100, top, 40, 40);
    const popover = show('probe');
    const at = () => [popover.style.top, popover.style.left];
    const pressedAt = at();
    // jsdom has no PointerEvent
    const pointer = (type: string) =>
      act(() => {
        buttonNamed('Start').dispatchEvent(new MouseEvent(type, { bubbles: true }));
      });
    const moveAnchor = () =>
      act(() => {
        top = 400;
        window.dispatchEvent(new Event('resize'));
      });

    pointer('pointerdown');
    moveAnchor();
    expect(at()).toEqual(pressedAt);

    pointer('pointerup');
    await act(() => new Promise((resolve) => setTimeout(resolve)));
    expect(at()).not.toEqual(pressedAt);
  });

  describe('that shows unasked, beside its anchor, as the offer', () => {
    function Unasked({ label }: { label: string }) {
      return (
        <GuidePopover
          kind="offer"
          anchor="probe"
          fromAnchor
          said="An offer. Press Tab to reach it."
          title={label}
          text="An offer"
          actions={
            <>
              <button>Not now</button>
              <button>Start</button>
            </>
          }
        />
      );
    }

    const render = (label = 'Offer') =>
      act(() =>
        root!.render(
          <MantineProvider>
            <Unasked label={label} />
          </MantineProvider>
        )
      );

    // The anchor, then the control after it on the page, then the popover, in a portal at the end
    function showUnasked(): { anchor: HTMLButtonElement; next: HTMLButtonElement } {
      const anchor = addAnchor();
      const next = document.createElement('button');
      next.textContent = 'Next on the page';
      next.dataset.tour = 'after-probe';
      document.body.append(next);
      host = document.createElement('div');
      document.body.append(host);
      root = createRoot(host);
      render();
      return { anchor, next };
    }

    afterEach(() => document.querySelector('[data-tour="after-probe"]')?.remove());

    const status = () => document.querySelector<HTMLElement>('[role="status"]');

    it("says itself once in a polite live region as it shows, and doesn't take the focus", async () => {
      showUnasked();
      expect(document.activeElement).toBe(document.body);
      expect(status()?.getAttribute('aria-live')).toBe('polite');
      await settle();
      expect(status()?.textContent).toBe('An offer. Press Tab to reach it.');
      expect(document.activeElement).toBe(document.body);
    });

    it("doesn't say itself again as it renders again", async () => {
      showUnasked();
      await settle();
      const region = status();
      const changes: MutationRecord[] = [];
      const observer = new MutationObserver((records) => changes.push(...records));
      observer.observe(region!, { childList: true, characterData: true, subtree: true });
      render('Offer, again');
      await settle();
      observer.disconnect();
      expect(status()).toBe(region);
      expect(changes).toEqual([]);
    });

    it('is next after its anchor with Tab: in from the anchor, back with Shift+Tab, and on to what follows the anchor', () => {
      const { anchor, next } = showUnasked();
      anchor.focus();
      press('Tab');
      expect(document.activeElement).toBe(buttonNamed('Not now'));
      press('Tab', true);
      expect(document.activeElement).toBe(anchor);
      press('Tab');
      press('Tab');
      expect(document.activeElement).toBe(buttonNamed('Start'));
      press('Tab');
      expect(document.activeElement).toBe(next);
    });

    it("leaves Tab to the anchor's menu while it's open", () => {
      const { anchor } = showUnasked();
      anchor.setAttribute('aria-expanded', 'true');
      anchor.focus();
      press('Tab');
      expect(document.activeElement).toBe(anchor);
    });

    it("doesn't take Tab from the anchor where it isn't asked to", () => {
      const anchor = addAnchor();
      show('probe');
      anchor.focus();
      press('Tab');
      expect(document.activeElement).toBe(anchor);
    });
  });

  describe('with no anchor, as the end', () => {
    // The end, with Close, and what Escape does in it
    function End({ onEscape }: { onEscape?: boolean }) {
      const [shown, setShown] = useState(true);
      if (!shown) return null;
      return (
        <GuidePopover
          kind="end"
          title="Done"
          text="The end"
          onEscape={onEscape ? () => setShown(false) : undefined}
          actions={
            <>
              <button onClick={() => setShown(false)}>Close</button>
              <button>Make</button>
            </>
          }
        />
      );
    }

    // As the tutorial's, under an owner that stays, as on the dagboard's page
    function showEnd(onEscape = true) {
      host = document.createElement('div');
      document.body.append(host);
      root = createRoot(host);
      act(() =>
        root!.render(
          <MantineProvider>
            <FocusChecksOwner>
              <End onEscape={onEscape} />
            </FocusChecksOwner>
          </MantineProvider>
        )
      );
    }

    const end = () => document.querySelector('[data-first-app="end"]');

    // A control of the page that had the focus before it went into the popover
    function focusFromPage(): HTMLButtonElement {
      const control = addAnchor();
      control.focus();
      act(() => buttonNamed('Make').focus());
      return control;
    }

    it('closes on Escape, and gives the focus back to where it came from', async () => {
      showEnd();
      const from = focusFromPage();
      press('Escape');
      await settle();
      expect(end()).toBeNull();
      expect(document.activeElement).toBe(from);
    });

    it('gives the focus back to where it came from once Close ends it', async () => {
      showEnd();
      const from = focusFromPage();
      choose('Close');
      await settle();
      expect(end()).toBeNull();
      expect(document.activeElement).toBe(from);
    });

    it("gives the focus to the toolbar's Edit where the control it came from is gone", async () => {
      const edit = document.createElement('button');
      edit.dataset.tour = 'dagboard-toolbar-edit';
      document.body.append(edit);
      showEnd();
      const from = focusFromPage();
      from.remove();
      choose('Close');
      await settle();
      expect(end()).toBeNull();
      expect(document.activeElement).toBe(edit);
    });

    it('stays on Escape where it has nothing for Escape to do', () => {
      showEnd(false);
      focusFromPage();
      press('Escape');
      expect(end()).not.toBeNull();
      expect(document.activeElement).toBe(buttonNamed('Make'));
    });
  });
});

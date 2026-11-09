// @vitest-environment jsdom
// jsdom provides the document that buttonsOf reads.
import { describe, expect, it } from 'vitest';

import {
  buttonsOf,
  focusAnchor,
  leavesPopover,
  tabTarget,
} from './popover-focus.ts';

describe('tabTarget', () => {
  it('goes to the next button, and from the last round to the first', () => {
    expect(tabTarget(0, 3, false)).toBe(1);
    expect(tabTarget(2, 3, false)).toBe(0);
  });

  it('goes back to the button before, and from the first round to the last', () => {
    expect(tabTarget(2, 3, true)).toBe(1);
    expect(tabTarget(0, 3, true)).toBe(2);
  });

  it('goes to the first, or back to the last, when no button has the focus', () => {
    expect(tabTarget(-1, 3, false)).toBe(0);
    expect(tabTarget(-1, 3, true)).toBe(2);
  });
});

describe('buttonsOf', () => {
  it('lists the buttons that can take the focus, in order', () => {
    const popover = document.createElement('div');
    popover.innerHTML =
      '<button>Back</button><button disabled>Off</button><span><button>Next</button></span>';
    expect(buttonsOf(popover).map((button) => button.textContent)).toEqual([
      'Back',
      'Next',
    ]);
  });

  it('lists none without a popover', () => {
    expect(buttonsOf(null)).toEqual([]);
  });
});

describe('leavesPopover', () => {
  it('leaves from the last button forwards, and from the first backwards', () => {
    expect(leavesPopover(2, 3, false)).toBe(true);
    expect(leavesPopover(0, 3, true)).toBe(true);
    expect(leavesPopover(1, 3, false)).toBe(false);
    expect(leavesPopover(1, 3, true)).toBe(false);
  });

  it('stays when no button has the focus, as Tab goes to one', () => {
    expect(leavesPopover(-1, 3, false)).toBe(false);
    expect(leavesPopover(-1, 3, true)).toBe(false);
  });
});

describe('focusAnchor', () => {
  it('focuses the anchor, or else the first control in it', () => {
    const button = document.createElement('button');
    document.body.append(button);
    expect(focusAnchor(button)).toBe(true);
    expect(document.activeElement).toBe(button);

    const part = document.createElement('div');
    part.innerHTML = '<span>Inputs</span><input><button>More</button>';
    document.body.append(part);
    expect(focusAnchor(part)).toBe(true);
    expect(document.activeElement).toBe(part.querySelector('input'));
    button.remove();
    part.remove();
  });

  it('takes nothing without an anchor, or one with no control', () => {
    expect(focusAnchor(null)).toBe(false);
    const text = document.createElement('p');
    document.body.append(text);
    expect(focusAnchor(text)).toBe(false);
    text.remove();
  });
});


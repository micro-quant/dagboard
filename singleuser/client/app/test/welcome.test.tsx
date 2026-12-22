// @vitest-environment jsdom
// The welcome's suggestions, on fake timers: each typed out a character at a time, held with
// ↵ after it, faded, then the next; ↵, Tab and Enter, which put the one shown in the prompt, focused with the
// caret at its end; the focus, which stops the typing, and text, which hides the suggestion until
// the prompt is emptied and left; and with reduced motion, each shown whole for a few seconds.
import { act } from 'react';
import { STILL_FOR, TYPING } from '@microquant/app-shell/home/Suggestions.tsx';
import { suggestions } from '@microquant/app-shell/home/suggestions.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { find, openApp } from './app.tsx';

const [FIRST, SECOND] = suggestions() as [string, string];

const layer = () => document.querySelector('[data-testid="prompt-suggestion"]');
const typed = () => document.querySelector<HTMLElement>('[data-testid="suggestion-typed"]')!;
const caret = () => typed().querySelector('.prompt-caret');
const useButton = () => document.querySelector<HTMLButtonElement>('button[aria-label^="Use the suggestion: "]');

afterEach(() => {
  vi.useRealTimers();
});

/**
 * The welcome's prompt, with its suggestions started over on fake timers: the focus and its loss
 * start the one shown over, now on the fake clock.
 */
async function welcome(): Promise<HTMLTextAreaElement> {
  await openApp('/~');
  const prompt = await find<HTMLTextAreaElement>('textarea[aria-label="What do you want to dagboard?"]');
  await find('[data-testid="suggestion-typed"]');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  act(() => prompt.focus());
  act(() => prompt.blur());
  return prompt;
}

/** Moves the clock on by `ms`, a millisecond at a time, so React renders and sets the next timer in between. */
function advance(ms: number) {
  for (let i = 0; i < ms; i++) {
    act(() => {
      vi.advanceTimersByTime(1);
    });
  }
}

/** Sets the prompt's text, which React controls, as typing does. */
function typeInto(prompt: HTMLTextAreaElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(prompt, value);
    prompt.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Presses Tab in the prompt, and says whether the prompt took it. */
function pressTab(prompt: HTMLTextAreaElement): boolean {
  const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  act(() => {
    prompt.dispatchEvent(event);
  });
  return event.defaultPrevented;
}

describe("the welcome's suggestions", () => {
  it('types each one out with a caret, then holds it with ↵ after it, fades it and types the next, behind the whole one as the placeholder', async () => {
    const prompt = await welcome();
    expect(typed().textContent).toBe('');
    expect(typed().getAttribute('aria-hidden')).toBe('true');
    expect(prompt.placeholder).toBe(FIRST);
    expect(useButton()).toBeNull();

    advance(10 * TYPING.type);
    expect(typed().textContent).toBe(FIRST.slice(0, 10));
    expect(caret()).not.toBeNull();
    expect(useButton()).toBeNull();
    advance((FIRST.length - 10) * TYPING.type);
    expect(typed().textContent).toBe(FIRST);
    expect(caret()).toBeNull();
    expect(useButton()!.textContent).toBe('');
    expect(useButton()!.getAttribute('aria-label')).toBe(`Use the suggestion: ${FIRST}`);
    advance(TYPING.hold + TYPING.fade + TYPING.pause - 1);
    // Faded, never erased
    expect(typed().textContent).toBe(FIRST);
    advance(1);
    expect(prompt.placeholder).toBe(SECOND);
    expect(useButton()).toBeNull();
    advance(3 * TYPING.type);
    expect(typed().textContent).toBe(SECOND.slice(0, 3));
  });

  it('puts the one shown in the prompt from ↵, and from Tab, focused with the caret at its end', async () => {
    const prompt = await welcome();
    advance(FIRST.length * TYPING.type);
    act(() => useButton()!.click());
    expect(prompt.value).toBe(FIRST);
    expect(document.activeElement).toBe(prompt);
    expect([prompt.selectionStart, prompt.selectionEnd]).toEqual([FIRST.length, FIRST.length]);
    expect(layer()).toBeNull();
    // With text, Tab is the browser's
    expect(pressTab(prompt)).toBe(false);

    typeInto(prompt, '');
    expect(typed().textContent).toBe(FIRST);
    expect(pressTab(prompt)).toBe(true);
    expect(prompt.value).toBe(FIRST);
    expect([prompt.selectionStart, prompt.selectionEnd]).toEqual([FIRST.length, FIRST.length]);
  });

  it('stops while the prompt has the focus, hides while it has text, and types again once it is emptied and left', async () => {
    const prompt = await welcome();
    advance(8 * TYPING.type);
    act(() => prompt.focus());
    expect(typed().textContent).toBe(FIRST);
    expect(caret()).toBeNull();
    advance(FIRST.length * TYPING.type + TYPING.hold + 1000);
    expect(typed().textContent).toBe(FIRST);
    expect(prompt.placeholder).toBe(FIRST);

    typeInto(prompt, 'A chart of');
    expect(layer()).toBeNull();
    advance(TYPING.hold);
    typeInto(prompt, '');
    expect(typed().textContent).toBe(FIRST);
    act(() => prompt.blur());
    expect(typed().textContent).toBe('');
    advance(3 * TYPING.type);
    expect(typed().textContent).toBe(FIRST.slice(0, 3));
  });

  it('stays while ↵ has the focus, which it keeps, and holds again once the focus leaves', async () => {
    const prompt = await welcome();
    advance(FIRST.length * TYPING.type + TYPING.hold);
    act(() => useButton()!.focus());
    advance(TYPING.hold + TYPING.fade + TYPING.pause + 5000);
    expect(typed().textContent).toBe(FIRST);
    expect(typed().parentElement!.style.opacity).toBe('1');
    expect(document.activeElement).toBe(useButton());
    expect(prompt.placeholder).toBe(FIRST);

    act(() => useButton()!.blur());
    advance(TYPING.hold - 1);
    expect(prompt.placeholder).toBe(FIRST);
    advance(TYPING.fade + TYPING.pause + 1);
    expect(prompt.placeholder).toBe(SECOND);
  });

  it('stays while ↵ has the pointer, not faded, and goes on once the pointer leaves', async () => {
    const prompt = await welcome();
    advance(FIRST.length * TYPING.type + TYPING.hold + 1);
    // Fading, as the pointer reaches ↵
    expect(typed().parentElement!.style.opacity).toBe('0');
    act(() => {
      useButton()!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }));
    });
    expect(typed().parentElement!.style.opacity).toBe('1');
    advance(TYPING.hold + TYPING.fade + TYPING.pause + 5000);
    expect(typed().textContent).toBe(FIRST);
    expect(prompt.placeholder).toBe(FIRST);

    act(() => {
      useButton()!.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
    });
    advance(TYPING.hold + TYPING.fade + TYPING.pause);
    expect(prompt.placeholder).toBe(SECOND);
  });

  it('shows each one whole, with no caret, for a few seconds with reduced motion', async () => {
    window.matchMedia = vi.fn((query: string) => ({
      matches: query.includes('min-width') || query.includes('prefers-reduced-motion: reduce'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const prompt = await welcome();
    expect(typed().textContent).toBe(FIRST);
    expect(caret()).toBeNull();
    advance(STILL_FOR - 1);
    expect(typed().textContent).toBe(FIRST);
    advance(1);
    expect(typed().textContent).toBe(SECOND);
    expect(prompt.placeholder).toBe(SECOND);
  });
});

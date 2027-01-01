// @vitest-environment jsdom
// The app's takeover from index.html's copy of the first visit's home: the copy goes, and
// what was typed into its prompt goes to the app's, focused with the caret where it was, unless the
// app's has text of its own, once a press on the copy has ended and its click gone, and sent with the app's Go once Go takes it if the visitor sent it from
// the copy; once the app's home shows (test/home.test.tsx), or another page. The
// app keeps whether its home showed dagboards, for which the next page keeps no copy.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GO_WAIT, PRERENDERED_HOME_ID, PRERENDERED_HOME_KEY, rememberHome, takeOverOnOtherPages, takeOverPrerenderedHome } from '../src/prerendered-home.ts';

describe('the takeover', () => {
  let prompt: { text: string; setText: ReturnType<typeof vi.fn<(text: string) => void>> };

  beforeEach(() => {
    document.body.innerHTML = `<div id="${PRERENDERED_HOME_ID}"><div data-prompt="large"><textarea></textarea></div></div><div id="root"><div data-prompt="large"><textarea></textarea></div></div>`;
    // The app's prompt shows its text
    prompt = { text: '', setText: vi.fn<(text: string) => void>((text) => void (document.querySelector<HTMLTextAreaElement>('#root textarea')!.value = text)) };
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it("removes the copy, and gives the app's prompt the text typed into the copy's, with the focus and the caret, at once", () => {
    const field = document.querySelector<HTMLTextAreaElement>(`#${PRERENDERED_HOME_ID} textarea`)!;
    field.value = 'Prices of my portfolio';
    field.focus();
    field.setSelectionRange(3, 6);
    // React shows the text later
    prompt.setText.mockImplementation(() => {});
    takeOverPrerenderedHome(prompt);
    expect(document.getElementById(PRERENDERED_HOME_ID)).toBeNull();
    expect(prompt.setText).toHaveBeenCalledWith('Prices of my portfolio');
    // Before the next key, which would otherwise be lost
    const own = document.querySelector<HTMLTextAreaElement>('#root textarea')!;
    expect(own.value).toBe('Prices of my portfolio');
    expect(document.activeElement).toBe(own);
    expect([own.selectionStart, own.selectionEnd]).toEqual([3, 6]);
  });

  it("focuses the app's prompt once it's there, if it isn't yet", async () => {
    document.getElementById('root')!.innerHTML = '';
    const field = document.querySelector<HTMLTextAreaElement>(`#${PRERENDERED_HOME_ID} textarea`)!;
    field.value = 'Prices';
    field.focus();
    field.setSelectionRange(6, 6);
    prompt.setText.mockImplementation(() => {});
    takeOverPrerenderedHome(prompt);
    document.getElementById('root')!.innerHTML = '<div data-prompt="large"><textarea>Prices</textarea></div>';
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const own = document.querySelector<HTMLTextAreaElement>('#root textarea')!;
    expect(document.activeElement).toBe(own);
    expect([own.selectionStart, own.selectionEnd]).toEqual([6, 6]);
  });

  it("leaves the app's prompt as it is with nothing typed, or with text of its own", () => {
    takeOverPrerenderedHome(prompt);
    expect(prompt.setText).not.toHaveBeenCalled();

    document.body.insertAdjacentHTML('afterbegin', `<div id="${PRERENDERED_HOME_ID}"><textarea>typed</textarea></div>`);
    takeOverPrerenderedHome({ ...prompt, text: 'handed off' });
    expect(prompt.setText).not.toHaveBeenCalled();
    expect(document.getElementById(PRERENDERED_HOME_ID)).toBeNull();
  });

  it("presses the app's Go, once it takes the text, when the visitor sent it from the copy", async () => {
    document.getElementById('root')!.querySelector('[data-prompt]')!.insertAdjacentHTML('beforeend', '<button aria-label="Go" disabled></button>');
    const go = document.querySelector<HTMLButtonElement>('#root button')!;
    const clicked = vi.fn();
    go.addEventListener('click', clicked);
    const copy = document.getElementById(PRERENDERED_HOME_ID)!;
    copy.querySelector('textarea')!.value = 'Prices of my portfolio';
    copy.setAttribute('data-go', '');
    takeOverPrerenderedHome(prompt);
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(clicked).not.toHaveBeenCalled();
    // Once the app has read what it needs
    go.disabled = false;
    await vi.waitFor(() => expect(clicked).toHaveBeenCalledOnce());
  });

  it("leaves the app's Go alone when the visitor didn't send from the copy, or once it waited too long", async () => {
    vi.useFakeTimers();
    try {
      document.getElementById('root')!.querySelector('[data-prompt]')!.insertAdjacentHTML('beforeend', '<button aria-label="Go" disabled></button>');
      const go = document.querySelector<HTMLButtonElement>('#root button')!;
      const clicked = vi.fn();
      go.addEventListener('click', clicked);
      document.querySelector<HTMLTextAreaElement>(`#${PRERENDERED_HOME_ID} textarea`)!.value = 'typed';
      takeOverPrerenderedHome(prompt);
      go.disabled = false;
      await vi.advanceTimersByTimeAsync(GO_WAIT);
      expect(clicked).not.toHaveBeenCalled();

      go.disabled = true;
      document.body.insertAdjacentHTML('afterbegin', `<div id="${PRERENDERED_HOME_ID}" data-go><textarea>sent</textarea></div>`);
      takeOverPrerenderedHome(prompt);
      await vi.advanceTimersByTimeAsync(GO_WAIT + 100);
      go.disabled = false;
      await vi.advanceTimersByTimeAsync(1_000);
      expect(clicked).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits for a press on the copy to end, however long it takes, and for its click', async () => {
    vi.useFakeTimers();
    try {
      const copy = document.getElementById(PRERENDERED_HOME_ID)!;
      copy.setAttribute('data-pressed', '');
      const clicked = vi.fn(() => document.getElementById(PRERENDERED_HOME_ID) !== null);
      copy.addEventListener('click', clicked);
      takeOverPrerenderedHome(prompt);
      expect(document.getElementById(PRERENDERED_HOME_ID)?.hasAttribute('data-taking-over')).toBe(true);
      // A press held, as one whose release a busy page handles late, and moved with its button down;
      // jsdom has no PointerEvent
      await vi.advanceTimersByTimeAsync(60_000);
      document.body.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, buttons: 1 }));
      await vi.runOnlyPendingTimersAsync();
      expect(document.getElementById(PRERENDERED_HOME_ID)).not.toBeNull();
      // The release, then its click, in the same task
      document.body.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
      copy.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(clicked).toHaveReturnedWith(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(document.getElementById(PRERENDERED_HOME_ID)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends a press on the copy with its cancel, or with a move with no button down, once its release wasn't seen", async () => {
    vi.useFakeTimers();
    try {
      for (const ended of [new Event('pointercancel', { bubbles: true }), new MouseEvent('pointermove', { bubbles: true, buttons: 0 })]) {
        document.getElementById(PRERENDERED_HOME_ID)?.remove();
        document.body.insertAdjacentHTML('afterbegin', `<div id="${PRERENDERED_HOME_ID}" data-pressed><textarea>typed</textarea></div>`);
        prompt.setText.mockClear();
        takeOverPrerenderedHome(prompt);
        await vi.runOnlyPendingTimersAsync();
        expect(document.getElementById(PRERENDERED_HOME_ID), ended.type).not.toBeNull();
        document.body.dispatchEvent(ended);
        await vi.runOnlyPendingTimersAsync();
        expect(document.getElementById(PRERENDERED_HOME_ID), ended.type).toBeNull();
        expect(prompt.setText, ended.type).toHaveBeenCalledWith('typed');
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('happens once another page than the home has rendered', () => {
    let rendered: (event: { toLocation: { pathname: string } }) => void = () => {};
    const takeOver = vi.fn();
    takeOverOnOtherPages({ subscribe: (_, listener) => ((rendered = listener), () => {}) }, '/', takeOver);
    rendered({ toLocation: { pathname: '/' } });
    expect(takeOver).not.toHaveBeenCalled();
    rendered({ toLocation: { pathname: '/dagboards/prices' } });
    expect(takeOver).toHaveBeenCalledOnce();
  });
});

describe('what the home showed', () => {
  afterEach(() => localStorage.clear());

  it('is kept once it shows the dagboards, and forgotten once it shows the welcome again', () => {
    rememberHome(false);
    expect(localStorage.getItem(PRERENDERED_HOME_KEY)).toBe('off');
    rememberHome(true);
    expect(localStorage.getItem(PRERENDERED_HOME_KEY)).toBeNull();
  });

  it("is kept nowhere when storage isn't there", () => {
    expect(() => rememberHome(false, () => {
      throw new DOMException('denied', 'SecurityError');
    })).not.toThrow();
  });
});

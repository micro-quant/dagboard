// @vitest-environment jsdom
// The date fields' calendar by keyboard: Down arrow takes the focus to its day, Tab goes round its
// controls, Escape closes it from the field or from inside it, back to the field, and its icon
// buttons have names.
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider, Modal } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import CustomDate from './CustomDate.tsx';
import CustomDateRange from './CustomDateRange.tsx';
import CustomDateTime from './CustomDateTime.tsx';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no matchMedia, which Mantine reads for the color scheme and the breakpoints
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
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

const OCT_3 = new Date(Date.UTC(2025, 9, 3));

/** Waits past the popover's transition. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 300)));

/** Renders `field` in US formats, and resolves to its text field, focused, with its calendar shown. */
async function focused(field: ReactNode): Promise<HTMLInputElement> {
  await chooseLocale({ ...ENGLISH, formats: 'en-US', timeZone: 'UTC' });
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>{field}</MantineEmotionProvider>
      </MantineProvider>
    )
  );
  const input = document.querySelector<HTMLInputElement>('input:not([type="hidden"])')!;
  act(() => input.focus());
  await settle();
  return input;
}

/** Presses `key` on what has the focus. */
function press(key: string, init: KeyboardEventInit = {}): void {
  act(() => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
    );
  });
}

const calendar = () => document.querySelector<HTMLElement>('.mantine-Popover-dropdown[role="dialog"]');
const focusedName = () =>
  document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent;

describe('a date field’s calendar by keyboard', () => {
  it('takes the focus to the picked day with Down arrow, where arrows move between the days', async () => {
    const input = await focused(<CustomDate value={OCT_3} onChange={vi.fn()} />);
    expect(calendar()).not.toBeNull();
    press('ArrowDown');
    await settle();
    expect(focusedName()).toBe('3 October 2025');
    press('ArrowRight');
    expect(focusedName()).toBe('4 October 2025');
    expect(input.value).toBe('10/03/2025');
  });

  it('picks the focused day as it is pressed', async () => {
    const changes = vi.fn();
    await focused(<CustomDate value={OCT_3} onChange={changes} />);
    press('ArrowDown');
    await settle();
    press('ArrowRight');
    act(() => (document.activeElement as HTMLElement).click());
    expect(changes).toHaveBeenLastCalledWith(new Date(Date.UTC(2025, 9, 4)));
  });

  it('goes round the calendar’s controls with Tab and Shift+Tab', async () => {
    await focused(<CustomDate value={OCT_3} onChange={vi.fn()} />);
    press('ArrowDown');
    await settle();
    // The day, then the presets, the last of which goes back to the first control
    for (const name of ['Today', 'T-1', 'T-1W', 'T-1M', 'T-1Y']) {
      act(() => {
        const stops = [...calendar()!.querySelectorAll<HTMLElement>('button')].filter(
          (button) => button.tabIndex >= 0
        );
        stops[stops.indexOf(document.activeElement as HTMLElement) + 1]!.focus();
      });
      expect(focusedName()).toBe(name);
    }
    press('Tab');
    expect(focusedName()).toBe('Previous month');
    press('Tab', { shiftKey: true });
    expect(focusedName()).toBe('T-1Y');
    expect(calendar()!.contains(document.activeElement)).toBe(true);
  });

  it('names the calendar’s icon and level buttons', async () => {
    await focused(<CustomDate value={OCT_3} onChange={vi.fn()} />);
    const names = [...calendar()!.querySelectorAll('button')]
      .slice(0, 3)
      .map((button) => button.getAttribute('aria-label'));
    expect(names).toEqual(['Previous month', 'Choose a month', 'Next month']);
  });

  it('closes with Escape from inside, giving the focus back to the field without opening again', async () => {
    const input = await focused(<CustomDate value={OCT_3} onChange={vi.fn()} />);
    press('ArrowDown');
    await settle();
    press('Escape');
    await settle();
    expect(document.activeElement).toBe(input);
    expect(calendar()).toBeNull();
    expect(input.getAttribute('aria-expanded')).toBe('false');
    // Down arrow opens it again, with the focus on its day
    press('ArrowDown');
    await settle();
    expect(focusedName()).toBe('3 October 2025');
  });

  it('closes with Escape in the field', async () => {
    const input = await focused(<CustomDate value={OCT_3} onChange={vi.fn()} />);
    press('Escape');
    await settle();
    expect(calendar()).toBeNull();
    expect(document.activeElement).toBe(input);
  });

  it('keeps Escape from a dialog around the field while the calendar shows', async () => {
    const closeDialog = vi.fn();
    const input = await focused(
      <Modal opened onClose={closeDialog} title="Dialog" transitionProps={{ duration: 0 }}>
        <CustomDate value={OCT_3} onChange={vi.fn()} />
      </Modal>
    );
    // The dialog's focus trap takes the focus to its first control as it opens
    act(() => input.focus());
    await settle();
    expect(calendar()).not.toBeNull();
    // From a day in the calendar, then from the field
    press('ArrowDown');
    await settle();
    press('Escape');
    await settle();
    expect(document.activeElement).toBe(input);
    act(() => input.blur());
    act(() => input.focus());
    await settle();
    expect(calendar()).not.toBeNull();
    press('Escape');
    await settle();
    expect(calendar()).toBeNull();
    expect(closeDialog).not.toHaveBeenCalled();
    // With the calendar closed, Escape is the dialog's again
    press('Escape');
    expect(closeDialog).toHaveBeenCalledTimes(1);
  });

  it('takes a typed day before the focus goes to the calendar', async () => {
    const changes = vi.fn();
    const input = await focused(<CustomDate value={OCT_3} onChange={changes} />);
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '10/20/2025');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    press('ArrowDown');
    expect(changes).toHaveBeenLastCalledWith(new Date(Date.UTC(2025, 9, 20)));
  });

  it('leaves Shift+Down to the field’s text', async () => {
    const input = await focused(<CustomDate value={OCT_3} onChange={vi.fn()} />);
    press('ArrowDown', { shiftKey: true });
    await settle();
    expect(document.activeElement).toBe(input);
  });

  it('works the same in a range field, whose presets Tab reaches', async () => {
    const input = await focused(
      <CustomDateRange
        value={{ fromDate: OCT_3, toDate: new Date(Date.UTC(2025, 9, 10)) }}
        onChange={vi.fn()}
      />
    );
    press('ArrowDown');
    await settle();
    expect(calendar()!.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.tagName).toBe('BUTTON');
    // Shift+Tab from the first control goes round to the last preset
    act(() => calendar()!.querySelector<HTMLElement>('button')!.focus());
    press('Tab', { shiftKey: true });
    expect(focusedName()).toBe('YTD');
    press('Escape');
    await settle();
    expect(document.activeElement).toBe(input);
    expect(calendar()).toBeNull();
  });

  it('works the same in a date and time field, whose time field ends the round', async () => {
    const input = await focused(<CustomDateTime value={OCT_3} onChange={vi.fn()} timeZone="UTC" />);
    press('ArrowDown');
    await settle();
    expect(focusedName()).toBe('3 October 2025');
    const time = calendar()!.querySelector<HTMLInputElement>('input')!;
    act(() => time.focus());
    press('Tab');
    expect(focusedName()).toBe('Previous month');
    press('Escape');
    await settle();
    expect(document.activeElement).toBe(input);
  });
});

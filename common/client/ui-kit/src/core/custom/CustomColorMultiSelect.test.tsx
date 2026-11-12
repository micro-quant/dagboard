// @vitest-environment jsdom
// A list of colours shows each as a swatch; the picker adds, moves, deletes and edits them,
// within the list's min and max, and a read-only list offers none of it. The picker says which
// colour it's on, whose swatch is marked, and its controls say what they do in words. The keyboard
// reaches the swatches, Escape closes the picker, and the focus goes back to the list as it closes.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider, Modal } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { CustomColorMultiSelect } from './CustomColorMultiSelect.tsx';
import { DEFAULT_PICKER_COLOR, isValidColor } from './CustomColorMultiSelect/colors.ts';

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
  // nor ResizeObserver, which the popover's positioning reads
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

const RED = 'rgba(255, 0, 0, 1)';
const BLUE = 'rgba(0, 0, 255, 1)';

/** Renders a controlled list of `value` with `extra` props, and returns its swatches and onChange. */
function render(
  value: string[],
  extra: { min?: number; max?: number; readOnly?: boolean } = {}
) {
  const onChange = vi.fn();
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <CustomColorMultiSelect label="Colors" value={value} onChange={onChange} {...extra} />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
  const swatches = [...container.querySelectorAll<HTMLElement>('.mantine-Badge-root')];
  return { swatches, onChange };
}

/** Clicks `el`, which opens the picker, and waits for the popover's transition to show it. */
async function open(el: HTMLElement): Promise<void> {
  act(() => el.click());
  await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
}

/** The button named `name`, by its aria-label or else its words, in the input or in the open picker. */
function button(name: string): HTMLElement | null {
  return (
    document.querySelector<HTMLElement>(`[aria-label="${name}"]`) ??
    [...document.querySelectorAll<HTMLElement>('button:not([aria-label])')].find(
      (el) => el.textContent?.trim() === name
    ) ??
    null
  );
}

/** What the open picker says it's on. */
const caption = () => document.querySelector('[data-picker-caption]')?.textContent;

/** The swatches marked as the one the picker is on, by their place. */
const marked = (swatches: HTMLElement[]) =>
  swatches.flatMap((swatch, i) => (swatch.getAttribute('aria-current') === 'true' ? [i] : []));

describe('CustomColorMultiSelect', () => {
  it('shows one swatch per colour', () => {
    const { swatches } = render([RED, BLUE]);
    expect(swatches).toHaveLength(2);
  });

  it('adds the default colour from the plus button', async () => {
    const { onChange } = render([RED]);
    await open(button('Add new color')!);
    act(() => button('Add color')!.click());
    expect(onChange).toHaveBeenCalledWith([RED, DEFAULT_PICKER_COLOR]);
  });

  it('moves a clicked colour right, and never left of the first', async () => {
    const { swatches, onChange } = render([RED, BLUE]);
    await open(swatches[0]!);
    expect(button('Move color left')).toHaveProperty('disabled', true);
    act(() => button('Move color right')!.click());
    expect(onChange).toHaveBeenLastCalledWith([BLUE, RED]);
  });

  it('deletes a clicked colour, but not below min', async () => {
    const { swatches, onChange } = render([RED, BLUE]);
    await open(swatches[1]!);
    act(() => button('Delete color')!.click());
    expect(onChange).toHaveBeenCalledWith([RED]);

    act(() => root?.unmount());
    const withMin = render([RED, BLUE], { min: 2 });
    await open(withMin.swatches[1]!);
    expect(button('Delete color')).toBeNull();
  });

  it('deletes the colour at its place, the one of two the same that was clicked', async () => {
    const { swatches, onChange } = render([RED, BLUE, RED]);
    await open(swatches[2]!);
    act(() => button('Delete color')!.click());
    expect(onChange).toHaveBeenCalledWith([RED, BLUE]);
  });

  it('applies an edited colour in its place', async () => {
    const { swatches, onChange } = render([RED, BLUE]);
    await open(swatches[0]!);
    expect(button('Add color')).toBeNull();
    act(() => button('Apply')!.click());
    expect(onChange).toHaveBeenCalledWith([RED, BLUE]);
  });

  it("says which colour it's on, and marks that swatch only, of two the same", async () => {
    const { swatches } = render([RED, BLUE, RED]);
    expect(marked(swatches)).toEqual([]);
    await open(swatches[2]!);
    expect(caption()).toBe('Color 3 of 3');
    expect(marked(swatches)).toEqual([2]);
    expect(swatches[2]!.hasAttribute('data-editing')).toBe(true);
  });

  it('says a new colour is new, with Add color and no Apply, Delete or Move', async () => {
    const { swatches } = render([RED, BLUE]);
    await open(button('Add new color')!);
    expect(caption()).toBe('New color');
    expect(marked(swatches)).toEqual([]);
    expect(button('Add color')).not.toBeNull();
    expect(button('Apply')).toBeNull();
    expect(button('Delete color')).toBeNull();
    expect(document.querySelector('[role="group"]')).toBeNull();
  });

  it('names its controls in words in sight, not only in tooltips', async () => {
    const { swatches } = render([RED, BLUE]);
    await open(swatches[0]!);
    expect(button('Random color')!.textContent).toBe('Random color');
    expect(button('Delete color')!.textContent).toBe('Delete');
    // Move's arrows are a group that its caption names
    const move = document.querySelector<HTMLElement>('[role="group"]')!;
    expect(document.getElementById(move.getAttribute('aria-labelledby')!)?.textContent).toBe('Move');
    expect(move.contains(button('Move color right'))).toBe(true);
  });

  it('offers no plus button at max, nor when read-only', async () => {
    render([RED, BLUE], { max: 2 });
    expect(button('Add new color')).toBeNull();
    act(() => root?.unmount());

    const readOnly = render([RED], { readOnly: true });
    expect(button('Add new color')).toBeNull();
    await open(readOnly.swatches[0]!);
    expect(button('Apply')).toBeNull();
  });
});

/** Presses Escape on what has the focus, and waits for the popover's transition. */
async function escape(): Promise<void> {
  act(() => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
}

/** Puts the focus on the open picker's text field, as its focus trap does in a browser. */
function focusPicker(): void {
  act(() => document.querySelector<HTMLElement>('.mantine-Popover-dropdown input')!.focus());
}

/** Whether the picker shows, as the list's field tells assistive technology. */
const pickerShown = () =>
  document.querySelector('[aria-haspopup="dialog"]')?.getAttribute('aria-expanded') === 'true';

describe('CustomColorMultiSelect by keyboard', () => {
  it('makes each swatch of a list that can change a button named after its colour', () => {
    const { swatches } = render([RED, BLUE]);
    expect(swatches.map((swatch) => swatch.tagName)).toEqual(['BUTTON', 'BUTTON']);
    expect(swatches[0]!.getAttribute('aria-label')).toBe(`Edit color ${RED}`);
    act(() => root?.unmount());

    const readOnly = render([RED], { readOnly: true });
    expect(readOnly.swatches[0]!.tagName).toBe('DIV');
    expect(readOnly.swatches[0]!.getAttribute('aria-label')).toBeNull();
  });

  it('closes the picker with Escape, leaving the list as it was, back on the plus button', async () => {
    const { onChange } = render([RED]);
    const plus = button('Add new color')!;
    act(() => plus.focus());
    await open(plus);
    focusPicker();
    expect(pickerShown()).toBe(true);
    await escape();
    expect(pickerShown()).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button('Add new color'));
  });

  it('gives the focus back to the swatch edited, or to the one now at its place', async () => {
    const { swatches, onChange } = render([RED, BLUE]);
    act(() => swatches[0]!.focus());
    await open(swatches[0]!);
    focusPicker();
    await escape();
    expect(document.activeElement).toBe(swatches[0]);

    await open(swatches[1]!);
    focusPicker();
    act(() => button('Delete color')!.click());
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(onChange).toHaveBeenCalledWith([RED]);
    // The list's owner hasn't taken the change, so the swatch is still there
    expect(document.activeElement?.getAttribute('aria-label')).toBe(`Edit color ${BLUE}`);
  });

  it('keeps the Escape that closes the picker from a dialog around it', async () => {
    const closeDialog = vi.fn();
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    act(() =>
      root!.render(
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <Modal opened onClose={closeDialog} title="Settings" transitionProps={{ duration: 0 }}>
              <CustomColorMultiSelect label="Colors" value={[RED]} onChange={vi.fn()} />
            </Modal>
          </MantineEmotionProvider>
        </MantineProvider>
      )
    );
    await open(button('Add new color')!);
    focusPicker();
    expect(pickerShown()).toBe(true);
    await escape();
    expect(pickerShown()).toBe(false);
    expect(closeDialog).not.toHaveBeenCalled();
  });
});

describe('isValidColor', () => {
  it('takes hex, rgb and rgba colours, and nothing else', () => {
    expect(isValidColor('#3e8185')).toBe(true);
    expect(isValidColor('#fff')).toBe(true);
    expect(isValidColor('rgb(62, 129, 133)')).toBe(true);
    expect(isValidColor('rgba(62, 129, 133, 0.5)')).toBe(true);
    expect(isValidColor('teal')).toBe(false);
    expect(isValidColor('rgb(62, 129)')).toBe(false);
  });
});

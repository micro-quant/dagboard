// @vitest-environment jsdom
// A toolbar button's tooltip closes once the button is clicked, and stays closed as the pointer
// leaves, though a tooltip stays open a moment after the pointer leaves its target: shown again for
// that moment, it would take an Escape meant for the page, such as the one that ends the full view.
import { act } from 'react';
import { MantineProvider, Tooltip } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ToolbarButton } from './ToolbarButton.tsx';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// As the app's theme has it, so the pointer can move onto the tooltip
const CLOSE_DELAY = 150;

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  // Mantine reads the color scheme through matchMedia, which jsdom lacks
  window.matchMedia = vi.fn((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
});

const tooltip = () =>
  document.querySelector<HTMLElement>('[role="tooltip"]')?.textContent;

function pointer(button: HTMLElement, onto: boolean) {
  act(() => {
    button.dispatchEvent(
      new MouseEvent(onto ? 'mouseover' : 'mouseout', { bubbles: true })
    );
    button.dispatchEvent(
      new MouseEvent(onto ? 'mouseenter' : 'mouseleave', { bubbles: false })
    );
  });
}

const after = (ms: number) =>
  act(() => new Promise((resolve) => setTimeout(resolve, ms)));

it('keeps its tooltip closed after a click as the pointer leaves, and shows it again once the pointer comes back', async () => {
  const onClick = vi.fn();
  act(() =>
    root.render(
      <MantineProvider
        stylesTransform={emotionTransform}
        theme={{
          components: {
            Tooltip: Tooltip.extend({
              defaultProps: { closeDelay: CLOSE_DELAY },
            }),
          },
        }}
      >
        <MantineEmotionProvider>
          <ToolbarButton
            label="Full screen"
            icon="tabler:maximize"
            onClick={onClick}
            tourId="full-screen"
          />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
  const button = container.querySelector<HTMLElement>(
    '[data-tour="full-screen"]'
  )!;

  pointer(button, true);
  await vi.waitFor(() => expect(tooltip()).toBe('Full screen'));
  act(() => button.click());
  expect(onClick).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(tooltip()).toBeUndefined());

  // Off the button: closed, then and over the moment a tooltip stays open
  pointer(button, false);
  expect(tooltip()).toBeUndefined();
  await after(CLOSE_DELAY / 2);
  expect(tooltip()).toBeUndefined();
  await after(CLOSE_DELAY);
  expect(tooltip()).toBeUndefined();

  // Back on it, the tooltip shows again
  pointer(button, true);
  await vi.waitFor(() => expect(tooltip()).toBe('Full screen'));
});

it('keeps the same button, and its focus, as it turns disabled and back', async () => {
  const render = (disabled: boolean) =>
    act(() =>
      root.render(
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <ToolbarButton
              label="Save"
              icon="tabler:device-floppy"
              disabled={disabled}
              tourId="save"
            />
          </MantineEmotionProvider>
        </MantineProvider>
      )
    );
  render(false);
  const button = container.querySelector<HTMLElement>('[data-tour="save"]')!;
  act(() => button.focus());
  expect(document.activeElement).toBe(button);

  render(true);
  expect(container.querySelector('[data-tour="save"]')).toBe(button);
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect(document.activeElement).toBe(button);
  // A disabled one has no tooltip of its own, so a Tooltip around it can give the reason
  pointer(button, true);
  await after(50);
  expect(tooltip()).toBeUndefined();
  pointer(button, false);

  render(false);
  expect(container.querySelector('[data-tour="save"]')).toBe(button);
  expect(button.hasAttribute('aria-disabled')).toBe(false);
  expect(document.activeElement).toBe(button);
  pointer(button, true);
  await vi.waitFor(() => expect(tooltip()).toBe('Save'));
});

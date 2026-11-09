// @vitest-environment jsdom
// A button that shows only its icon on a narrow screen keeps its text as its name, so a screen
// reader still says what it does.
import { act, forwardRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import CustomButton from './CustomButton.tsx';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon({ icon }: { icon: string }, _ref) {
    return <svg data-iconify={icon} aria-hidden="true" />;
  }),
}));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  window.innerWidth = 1024;
});

function draw(width: number, button: React.ReactNode): HTMLButtonElement {
  window.innerWidth = width;
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>{button}</MantineEmotionProvider>
      </MantineProvider>
    )
  );
  return host.querySelector('button')!;
}

// The text a screen reader takes as the button's name: its label, else its content, leaving out
// what's hidden from it
function nameOf(button: HTMLButtonElement): string {
  const label = button.getAttribute('aria-label');
  if (label) return label;
  const copy = button.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove());
  return copy.textContent!.trim();
}

const icon = <svg aria-hidden="true" />;

test('keeps its text as its name when a narrow screen shows only its icon', () => {
  const button = draw(
    800,
    <CustomButton leftIcon={icon} onlyIconWhenExtraSmall>
      Delete
    </CustomButton>
  );
  // Only the icon shows: the text is in a visually hidden box
  expect(button.querySelector('[data-position="left"]')).toBeNull();
  expect(nameOf(button)).toBe('Delete');
});

test('shows its icon and its text on a wide screen', () => {
  const button = draw(
    1400,
    <CustomButton leftIcon={icon} onlyIconWhenExtraSmall>
      Delete
    </CustomButton>
  );
  expect(button.querySelector('[data-position="left"]')).not.toBeNull();
  expect(nameOf(button)).toBe('Delete');
});

test('keeps a name it was given', () => {
  const button = draw(
    800,
    <CustomButton leftIcon={icon} onlyIconWhenExtraSmall aria-label="Delete the pipeline">
      Delete
    </CustomButton>
  );
  expect(nameOf(button)).toBe('Delete the pipeline');
});

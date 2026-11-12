// @vitest-environment jsdom
// On a phone the Keyboard shortcuts page lists each group's keys, each with its action and
// description below it, since a table is wider than the screen in some languages; on a wider
// screen each group is a table.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { afterEach, describe, expect, it } from 'vitest';

import KeyboardShortcutsModal from './KeyboardShortcutsModal.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A screen as wide as `width`, in pixels, for the media queries' max-width in em. */
function screenOf(width: number) {
  window.matchMedia = (query: string) => {
    const max = /max-width: ([\d.]+)em/.exec(query);
    return {
      matches: max ? width <= Number(max[1]) * 16 : false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    } as MediaQueryList;
  };
}

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

function render(): HTMLElement {
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <KeyboardShortcutsModal />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
  return container;
}

describe('Keyboard shortcuts', () => {
  it("lists each group's keys on a phone, each with its action and description", () => {
    screenOf(390);
    const container = render();

    expect(container.querySelector('table')).toBeNull();
    const dagboards = container.querySelector('[data-shortcut-group="dagboards"]')!;
    const save = [...dagboards.querySelectorAll('li')].find(
      (item) => item.querySelector('[data-shortcut-keys]')?.textContent === 'Ctrl + S'
    );
    expect([...save!.querySelectorAll('p')].map((line) => line.textContent)).toEqual([
      'Save',
      "Saves a dagboard's changes while Edit is on, or the brick open in the editor.",
    ]);
  });

  it('is a table for each group, under its heading, on a wider screen', () => {
    screenOf(1024);
    const container = render();

    expect(container.querySelector('ul')).toBeNull();
    const groups = [...container.querySelectorAll('section')];
    expect(groups.map((group) => group.querySelector('h2')?.textContent)).toEqual([
      'Everywhere',
      'Dagboards',
      'Brick editor',
      'Assistant',
      'Code editor',
    ]);
    for (const group of groups) {
      const table = group.querySelector('table')!;
      expect(table.getAttribute('aria-labelledby')).toBe(group.querySelector('h2')!.id);
    }
  });
});

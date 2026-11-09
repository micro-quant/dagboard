// @vitest-environment jsdom
// The Input and Viz Brick choosers' cards: each is a button named by its widget and
// described by where it comes from, so a keyboard reaches it with Tab and picks it with Enter or
// Space, as a browser does for a button.

// First, so its mock of Iconify comes before any module that imports Iconify
import {
  button,
  click,
  openPage,
  waitForPage,
} from './DashboardPage.testing.tsx';
import { act } from 'react';
import { modals } from '@mantine/modals';
import { afterEach, describe, expect, it } from 'vitest';

import useLayoutStore from '../core/hooks/useLayoutStore.ts';

describe("the Input and Viz Brick choosers' cards", () => {
  afterEach(() => {
    act(() => modals.closeAll());
    act(() => useLayoutStore.getState().setDashboardEditMode(undefined));
  });

  const tour = (id: string) =>
    document.querySelector<HTMLElement>(`[data-tour='${id}']`);
  const modal = () =>
    document.querySelector<HTMLElement>('.mantine-Modal-content');
  // An element's name, from what labels it
  const nameOf = (element: HTMLElement) =>
    element
      .getAttribute('aria-labelledby')!
      .split(' ')
      .map((id) => document.getElementById(id)!.textContent)
      .join(' ');
  const descriptionOf = (element: HTMLElement) =>
    document.getElementById(element.getAttribute('aria-describedby')!)!
      .textContent;
  // The chooser's card named `name`, as a button
  const card = (name: string) =>
    [...modal()!.querySelectorAll<HTMLElement>('button[aria-labelledby]')].find(
      (b) => nameOf(b) === name
    );
  const openChooser = async (kind: 'input' | 'viz') => {
    await openPage();
    await click(button('Edit'));
    await click(tour('dagboard-add-floating')!);
    await waitForPage(() =>
      expect(tour(`dagboard-add-${kind}`)).not.toBeNull()
    );
    await click(tour(`dagboard-add-${kind}`)!);
    await waitForPage(() => expect(modal()).not.toBeNull());
  };

  for (const [kind, name, chooser] of [
    ['input', 'Text Input', 'Input Brick'],
    ['viz', 'Text Output', 'Viz Brick'],
  ] as const) {
    it(`makes each ${chooser} card a button named by its widget, which opens its editor`, async () => {
      await openChooser(kind);
      await waitForPage(() => expect(card(name)).toBeDefined());
      const choice = card(name)!;
      expect(choice.tagName).toBe('BUTTON');
      expect(choice.getAttribute('type')).toBe('button');
      // In the order of focus, as a button is
      expect(choice.tabIndex).toBe(0);
      expect(descriptionOf(choice)).toBe('Built-in');

      await click(choice);
      await waitForPage(() =>
        expect(tour('node-editor-save-button')).not.toBeNull()
      );
    });

    it(`moves the focus into the editor of the ${chooser} picked with the keyboard`, async () => {
      await openChooser(kind);
      await waitForPage(() => expect(card(name)).toBeDefined());
      const choice = card(name)!;
      act(() => choice.focus());
      expect(document.activeElement).toBe(choice);

      await click(choice);
      await waitForPage(() =>
        expect(tour('node-editor-save-button')).not.toBeNull()
      );
      // On the dialog's Close, as when the editor opens on its own
      await waitForPage(() =>
        expect(document.activeElement?.getAttribute('aria-label')).toBe(
          'Close'
        )
      );
      expect(modal()!.contains(document.activeElement)).toBe(true);
    });
  }
});

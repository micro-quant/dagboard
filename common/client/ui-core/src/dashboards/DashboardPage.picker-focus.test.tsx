// @vitest-environment jsdom
// The focus as a brick picked in the + menu's choosers opens its editor in their place, and as
// the editor closes back to the chooser: the dialog's content changes, so the focus moves into
// it rather than falling to the page.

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

const tour = (id: string) =>
  document.querySelector<HTMLElement>(`[data-tour='${id}']`);
const modal = () =>
  document.querySelector<HTMLElement>('.mantine-Modal-content');
const modalTitle = () =>
  document.querySelector('.mantine-Modal-title')?.textContent;

// A press from the keyboard: the control has the focus as it acts
async function press(element: HTMLElement) {
  act(() => element.focus());
  await click(element);
}

describe('the focus between a chooser of the + menu and the editor of the brick picked', () => {
  afterEach(() => {
    act(() => modals.closeAll());
    act(() => useLayoutStore.getState().setDashboardEditMode(undefined));
  });

  it('moves into the editor as it shows in place of the chooser, and back into the chooser as the editor closes', async () => {
    await openPage();
    await click(button('Edit'));
    await click(tour('dagboard-add-floating')!);
    await waitForPage(() => expect(tour('dagboard-add-input')).not.toBeNull());
    await click(tour('dagboard-add-input')!);
    await waitForPage(() => expect(modalTitle()).toBe('Input Brick Selection'));

    const textInput = [
      ...modal()!.querySelectorAll<HTMLElement>('button[aria-labelledby]'),
    ].find((b) => b.textContent?.includes('Text Input'))!;
    await press(textInput);
    await waitForPage(() => expect(modalTitle()).toBe('Edit Input Brick'));
    await waitForPage(() =>
      expect(modal()!.contains(document.activeElement)).toBe(true)
    );

    await press(modal()!.querySelector<HTMLElement>('.mantine-Modal-close')!);
    await waitForPage(() => expect(modalTitle()).toBe('Input Brick Selection'));
    await waitForPage(() =>
      expect(modal()!.contains(document.activeElement)).toBe(true)
    );
  });
});

// @vitest-environment jsdom
// The dialogs in the pseudo-locale, en-XA: Make, Share via git, Add a source, the
// conversion of code, and Import from a repo or folder, wrap their own text in t(), so none shows
// as plain English. What isn't the app's text, such as names and example URLs, may. Import from a
// repo or folder's title follows a language with a catalog too.
import { closeMakeDialog, openMakeDialog } from '@microquant/app-shell/make/make.ts';
import { chooseLocale, ENGLISH, PSEUDO_LOCALE } from '@microquant/model/core/i18n/locale';
import { GitSources } from '@microquant/monoserver/sources';
import useOverlayStore from '@microquant/ui-core/core/hooks/useOverlayStore.ts';
import type { OverlayType } from '@microquant/ui-core/core/types/OverlayType.ts';
import { act } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { startLocale } from '../src/locale.ts';
import { closeApp, eventually, giveSourceDrivers, openApp } from './app.tsx';
import { plainEnglish } from './pseudo.ts';

beforeAll(() => {
  startLocale();
});

afterEach(async () => {
  closeMakeDialog();
  closeApp();
  await chooseLocale(ENGLISH);
  localStorage.clear();
  sessionStorage.clear();
  giveSourceDrivers([]);
});

// Where backend-worker keeps the assistant's key, which the conversion asks for first
const STORED = 'microquant.assistant.key';
const KEY = 'sk-ant-api03-pseudo-test-key-0123456789';

const overlay = (activeOverlay: OverlayType) => () => useOverlayStore.getState().setActiveOverlay(activeOverlay);

/** Each dialog: how it opens, and what the app needs first for it to show more than a note. */
const DIALOGS: [string, () => void, () => void][] = [
  ['Make', openMakeDialog, () => undefined],
  ['Share via git', overlay({ type: 'shareRepo' }), () => undefined],
  [
    'Add a source',
    overlay({ type: 'addWorkspaceSource' }),
    () => giveSourceDrivers([new GitSources({ hosts: () => ({ hosts: new Map(), close: () => {} }) })]),
  ],
  ['Convert', overlay({ type: 'convertCode' }), () => sessionStorage.setItem(STORED, KEY)],
  ['Import from a repo or folder', overlay({ type: 'addSource' }), () => undefined],
];

/** The one dialog open, once it shows. */
const openDialog = () =>
  eventually(() => {
    const dialogs = document.querySelectorAll('.mantine-Modal-content');
    expect(dialogs).toHaveLength(1);
    return dialogs[0]!;
  });

describe('The dialogs in the pseudo-locale', () => {
  it.each(DIALOGS)('%s shows no text that t() left out', async (_name, open, before) => {
    before();
    await openApp('/~');
    await act(() => chooseLocale({ language: PSEUDO_LOCALE, formats: null, timeZone: null }));
    act(open);
    const dialog = await openDialog();
    // Its parts load what they show: give them a moment
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(plainEnglish(dialog)).toEqual([]);
  });
});

describe('Import from a repo or folder in German', () => {
  it('has its title in German', async () => {
    await openApp('/~');
    await act(() => chooseLocale({ language: 'de', formats: null, timeZone: null }));
    act(overlay({ type: 'addSource' }));
    const dialog = await openDialog();
    expect(dialog.querySelector('.mantine-Modal-title')?.textContent).toBe('Aus einem Repository oder Ordner importieren');
  });
});

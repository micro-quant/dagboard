// @vitest-environment jsdom
// The home, the sidebar and the app's pages in the pseudo-locale, en-XA, a shared link's
// page included: their own text is wrapped in t(), so none shows as plain English. What isn't the app's text, such as the samples'
// titles, the docs and the legal documents' names, may.
import { chooseLocale, ENGLISH, PSEUDO_LOCALE } from '@microquant/model/core/i18n/locale';
import { act } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { startLocale } from '../src/locale.ts';
import { click, closeApp, eventually, find, openApp } from './app.tsx';
import { plainEnglish } from './pseudo.ts';

beforeAll(() => {
  startLocale();
});

afterEach(async () => {
  closeApp();
  await chooseLocale(ENGLISH);
  localStorage.clear();
});

// Names that stay as they are: the tiers', the legal documents', which are in English, the keys',
// which the Keyboard shortcuts page draws as key caps, and the community's Discord
const NAMES = new Set([
  'Pro & Enterprise', 'Individual', 'Pro', 'Enterprise', 'Terms of Service', 'Privacy Policy', 'Cookie Policy', 'Disclaimer',
  'Tab', 'Ctrl', 'Shift', 'Alt', 'Option', 'Enter', 'Space', 'Escape',
  'Discord',
]);

/** The plain English in `root`, but for the samples' own text, on their tiles, and the dagboards' names. */
function appText(root: Element): string[] {
  const copy = root.cloneNode(true) as Element;
  for (const data of copy.querySelectorAll('[data-testid="sample-tile"], [data-testid="sidebar"] a[href^="/dagboards/"]')) {
    data.remove();
  }
  return plainEnglish(copy).filter((text) => !NAMES.has(text));
}

const pseudo = () => act(() => chooseLocale({ language: PSEUDO_LOCALE, formats: null, timeZone: null }));

describe('The app in the pseudo-locale', () => {
  it.each(['/', '/about', '/shortcuts', '/pro', '/no-such-page', '/open', '/open?src=folder:shared&dagboard=prices'])('%s shows no text that t() left out', async (path) => {
    await pseudo();
    await openApp(path);
    const main = await find(path === '/no-such-page' ? 'body' : 'main');
    // Its parts load what they show: give them a moment
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    const sidebar = document.querySelector('[data-testid="sidebar"]');
    expect({ main: appText(main), sidebar: sidebar === null ? [] : appText(sidebar) }).toEqual({ main: [], sidebar: [] });
  });

  it("shows Learn more's menu with no text that t() left out", async () => {
    await pseudo();
    await openApp('/');
    const learnMore = await eventually(() => {
      const found = [...document.querySelectorAll('[data-testid="sidebar"] button')].find((button) => /ɱóŕé/.test(button.textContent ?? ''));
      expect(found).toBeDefined();
      return found!;
    });
    await click(learnMore);
    const menu = await find('.mantine-Menu-dropdown');
    expect(appText(menu)).toEqual([]);
  });
});

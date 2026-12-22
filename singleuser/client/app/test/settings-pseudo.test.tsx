// @vitest-environment jsdom
// Settings in the pseudo-locale, en-XA: every section's own text is wrapped in t(), so none
// shows as plain English. What isn't the app's text, such as names, paths and the language and
// time zone lists, may.
import { chooseLocale, ENGLISH, PSEUDO_LOCALE } from '@microquant/model/core/i18n/locale';
import { act } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { startLocale } from '../src/locale.ts';
import { click, closeApp, eventually, find, openApp, openSettingsFromSidebar } from './app.tsx';
import { plainEnglish } from './pseudo.ts';

beforeAll(() => {
  startLocale();
});

afterEach(async () => {
  closeApp();
  await chooseLocale(ENGLISH);
  localStorage.clear();
});

describe('Settings in the pseudo-locale', () => {
  it('shows no section text that t() left out', async () => {
    await openApp('/~');
    await openSettingsFromSidebar();
    await act(() => chooseLocale({ language: PSEUDO_LOCALE, formats: null, timeZone: null }));
    const sections = await eventually(() => {
      const ids = [...document.querySelectorAll<HTMLElement>('[data-section]')].map((element) => element.dataset.section!);
      expect(ids.length).toBeGreaterThan(4);
      return ids;
    });
    const problems: Record<string, string[]> = {};
    for (const id of sections) {
      await click(await find(`[data-section="${id}"]`));
      const section = await find(`[data-testid="settings-section"][aria-labelledby="settings-${id}"]`);
      // Its parts load what they show: give them a moment
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      const plain = plainEnglish(section);
      if (plain.length > 0) problems[id] = plain;
    }
    const list = document.querySelector('[data-section]')!.parentElement!;
    expect({ sections: problems, list: plainEnglish(list) }).toEqual({ sections: {}, list: [] });
  });
});

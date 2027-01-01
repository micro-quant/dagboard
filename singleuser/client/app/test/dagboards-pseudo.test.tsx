// @vitest-environment jsdom
// A dagboard, its toolbar, Edit, Graph and a brick's page in the pseudo-locale, en-XA:
// their own text is wrapped in t(), so none shows as plain English. What isn't the app's text, such
// as the dagboard's names, its nodes', the brick kinds' names, the widgets' and the error a missing
// brick reports, may.
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import { chooseLocale, ENGLISH, PSEUDO_LOCALE } from '@microquant/model/core/i18n/locale';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { act } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { startLocale } from '../src/locale.ts';
import { click, closeApp, find, openApp } from './app.tsx';
// The dagboard's page loads with the file's imports, rather than in the first test that opens a
// dagboard, whose time would then hold the page's load too
import '@microquant/app-shell/routes/DagboardRoute.tsx';
import { plainEnglish } from './pseudo.ts';

const DAGBOARD = settingsAndLayouts as unknown as DagboardJson;
const PRICES = { org: '_root', bucket: '_private', id: 'prices' };
// The dagboard's own names: its tab's, its panels', its nodes' and its brick's, with its library and input
const NAMES = new Set(['prices', 'Text', 'Upper case', 'Echo', 'Echo input', 'Result', 'Upper', 'Upper again', 'upper', 'examples', 'text*']);
// A node's number and its brick's or widget's name, a widget's name in its graph box's line,
// and a brick kind's name, which stays in English
const NOT_APP_TEXT = /^\d+ \S|^Text (?:Input|Output)$|^(?:input|logic|link|viz) brick$|test\/shared\/examples/i;

beforeAll(() => {
  startLocale();
});

afterEach(async () => {
  closeApp();
  await chooseLocale(ENGLISH);
  localStorage.clear();
});

const pseudo = () => act(() => chooseLocale({ language: PSEUDO_LOCALE, formats: null, timeZone: null }));
/** A moment for the page's parts to load what they show. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 100)));

/** Opens the app at the saved dagboard prices, in the pseudo-locale. */
async function openPrices() {
  const app = await openApp('/~');
  await app.backend.dagboardRepository.put(PRICES, DAGBOARD, { singleValue: { description: 'Prices' } });
  await pseudo();
  await openApp('/dagboards/prices?layout=xl');
  return find('main');
}

/** The plain English in `root`, but for the dagboard's names and its missing brick's error. */
function appText(root: Element): string[] {
  return plainEnglish(root).filter((text) => !NAMES.has(text) && !NOT_APP_TEXT.test(text));
}

describe('A dagboard in the pseudo-locale', () => {
  it('shows no text that t() left out', async () => {
    const main = await openPrices();
    await settle();
    expect(appText(main)).toEqual([]);
  });

  it("shows no text that t() left out in the toolbar's More menu", async () => {
    await openPrices();
    await click(await find('[data-tour="dagboard-toolbar-more"]'));
    expect(appText(await find('[data-tour="dagboard-toolbar-more-menu"]'))).toEqual([]);
  });

  it('shows no text that t() left out with Edit on, and in its + menu', async () => {
    const main = await openPrices();
    await click(await find('[data-tour="dagboard-toolbar-edit"]'));
    await click(await find('[data-tour="dagboard-add-floating"]'));
    await settle();
    expect(appText(main)).toEqual([]);
    expect(appText(await find('[data-tour="dagboard-add-input"]'))).toEqual([]);
  });

  it('shows no text that t() left out in Graph', async () => {
    const main = await openPrices();
    await click(await find('[data-tour="dagboard-toolbar-graph"]'));
    await find('[data-tour="dagboard-graph"]');
    await settle();
    expect(appText(main)).toEqual([]);
  });

  it("shows no text that t() left out on a new brick's page", async () => {
    await pseudo();
    await openApp('/bricks/_new');
    const main = await find('main');
    await settle();
    expect(appText(main)).toEqual([]);
  });
});

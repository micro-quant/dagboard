// The gallery's search and filters, in jsdom on the cards and bar the build writes: the bar shows,
// the search matches every word in any order, without case or accents, and reads what a card
// doesn't show, each filter narrows the cards and combines with the others, the count and the line
// when none matches follow, Clear empties them, and the page's address keeps them and gives them back.
import type { Sample } from '@microquant/samples';
import { JSDOM } from 'jsdom';
import { beforeEach, describe, expect, it } from 'vitest';
import { cardShows, countText, matchesSearch, pickedUrl, searchText, startGallery } from '../src/gallery.ts';
import { gallery } from '../vite/pages.ts';

const sample = (id: string, fields: Partial<Sample>): Sample => ({
  id, file: id.toLowerCase().replace(/\W+/g, '-'), line: `${id}'s line.`, tags: ['sample', 'synthetic data'], credit: 'Made up.', licence: 'None.', category: 'Finance', ...fields,
});

const SAMPLES: Sample[] = [
  sample('Survival analysis', { category: 'Health', uses: ['Teaching', 'Research'], tags: ['sample', 'survival', 'synthetic data'] }),
  sample('Earthquakes', { category: 'Science and weather', uses: ['Research'], tags: ['sample', 'public data', 'web API'], credit: "The USGS's catalog." }),
  sample('Forecast with ARIMA', { category: 'Forecasting', uses: ['Teaching'], tags: ['sample', 'R', 'public data'] }),
  sample('Café sales', { category: 'Marketing and sales', uses: ['Business'], tags: ['sample', 'Python and R', 'synthetic data'] }),
];

// A page of its own, since the build's module reads its files by its own file: URL, which jsdom's environment doesn't give
let window: JSDOM['window'];
let document: Document;

/** The titles of the cards shown, in the page's order. */
const shown = () => [...document.querySelectorAll<HTMLElement>('.card')].filter((card) => !card.hidden).map((card) => card.querySelector('h2')!.textContent).sort();
const count = () => document.querySelector('[data-gallery-count]')!.textContent;
const tools = () => document.querySelector<HTMLElement>('[data-gallery-tools]')!;
const none = () => document.querySelector<HTMLElement>('[data-gallery-none]')!;
const barClear = () => document.querySelector<HTMLButtonElement>('.gallery-count [data-gallery-clear]')!;

function type(query: string) {
  const search = document.querySelector<HTMLInputElement>('input[name="q"]')!;
  search.value = query;
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
}

function choose(name: string, value: string) {
  const radio = document.querySelector<HTMLInputElement>(`input[name="${name}"][value="${value}"]`);
  if (radio !== null) {
    radio.checked = true;
    radio.dispatchEvent(new window.Event('change', { bubbles: true }));
    return;
  }
  const menu = document.querySelector<HTMLSelectElement>(`select[name="${name}"]`)!;
  menu.value = value;
  menu.dispatchEvent(new window.Event('change', { bubbles: true }));
}

function start(address = 'https://dagboard.ai/samples/?utm_source=newsletter') {
  window = new JSDOM(`<!doctype html><html><body><main>${gallery(SAMPLES)}</main></body></html>`, { url: address }).window;
  document = window.document;
  startGallery(document, window.location, window.history);
}

describe("the gallery's search", () => {
  beforeEach(() => start());

  it('shows the bar, hidden without the script, and every sample at first', () => {
    expect(tools().hidden).toBe(false);
    expect(shown()).toHaveLength(SAMPLES.length);
    expect(count()).toBe('4 samples');
    expect(none().hidden).toBe(true);
    expect(barClear().hidden).toBe(true);
  });

  it("matches every word typed, in any order, without case or accents, in what a card shows and in its tags, uses and data's credit", () => {
    type('analysis SURVIVAL');
    expect(shown()).toEqual(['Survival analysis']);
    type('cafe');
    expect(shown()).toEqual(['Café sales']);
    type('usgs');
    expect(shown()).toEqual(['Earthquakes']);
    type('teaching');
    expect(shown()).toEqual(['Forecast with ARIMA', 'Survival analysis']);
    type('live web');
    expect(shown()).toEqual(['Earthquakes']);
    expect(count()).toBe('1 of 4 samples');
    expect(barClear().hidden).toBe(false);
  });

  it('narrows by each filter, combined with the others and the search', () => {
    choose('use', 'research');
    expect(shown()).toEqual(['Earthquakes', 'Survival analysis']);
    choose('data', 'public-data');
    expect(shown()).toEqual(['Earthquakes']);
    choose('use', '');
    choose('language', 'r');
    expect(shown()).toEqual(['Forecast with ARIMA']);
    choose('language', 'python-and-r');
    choose('data', '');
    expect(shown()).toEqual(['Café sales']);
    choose('language', '');
    choose('topic', 'health');
    expect(shown()).toEqual(['Survival analysis']);
    type('arima');
    expect(shown()).toEqual([]);
  });

  it('says when no sample matches, and Clear empties the search and filters and shows them all', () => {
    choose('topic', 'forecasting');
    type('earthquakes');
    expect(shown()).toEqual([]);
    expect(count()).toBe('0 of 4 samples');
    expect(none().hidden).toBe(false);
    expect(barClear().hidden).toBe(true);
    none().querySelector('button')!.click();
    expect(shown()).toHaveLength(4);
    expect(none().hidden).toBe(true);
    expect(document.querySelector<HTMLInputElement>('input[name="topic"][value=""]')!.checked).toBe(true);
    expect(document.activeElement).toBe(document.querySelector('input[name="q"]'));
    expect(window.location.search).toBe('?utm_source=newsletter');
  });

  it("keeps the search and filters in the page's address, with its other parameters, and takes them from it", () => {
    type('sales');
    choose('use', 'business');
    expect(window.location.search).toBe('?utm_source=newsletter&q=sales&use=business');
    start('https://dagboard.ai/samples/?use=teaching&language=r&topic=nowhere');
    expect(window.location.search).toBe('?use=teaching&language=r&topic=nowhere');
    expect(shown()).toEqual(['Forecast with ARIMA']);
    expect(document.querySelector<HTMLInputElement>('input[name="use"][value="teaching"]')!.checked).toBe(true);
    // A value the bar doesn't have picks nothing
    expect(document.querySelector<HTMLInputElement>('input[name="topic"][value=""]')!.checked).toBe(true);
  });
});

describe("the gallery's matching", () => {
  it('reads text without case, accents or extra spaces, and wants every word', () => {
    expect(searchText('  Café   Crème\nÜber ')).toBe('cafe creme uber');
    expect(matchesSearch('survival analysis in python', 'Python  survival')).toBe(true);
    expect(matchesSearch('survival analysis in python', 'python r-language')).toBe(false);
    expect(cardShows({ use: 'teaching research', topic: 'health' }, 'x', { q: '', use: 'research', topic: '' }, ['use', 'topic'])).toBe(true);
    expect(cardShows({ use: 'teaching research', topic: 'health' }, 'x', { q: '', use: 'teach', topic: '' }, ['use', 'topic'])).toBe(false);
    expect(countText(1, 1)).toBe('1 sample');
    expect(countText(2, 9)).toBe('2 of 9 samples');
    expect(pickedUrl('https://dagboard.ai/samples/?q=old&ref=x', { q: '', use: 'teaching' })).toBe('https://dagboard.ai/samples/?ref=x&use=teaching');
  });
});

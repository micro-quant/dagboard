// @vitest-environment jsdom
// Settings → Language, on the app's harness: it lists English, the languages with a
// catalog, and in the tests' build the pseudo-locale, each named in itself; the formats and time zone start as "Same as language" and
// "Automatic"; each choice applies at once, as the list's status, the page's lang and the formats'
// example show, and is kept in this browser.
import { chooseLocale, dateTimeFormat, ENGLISH, t } from '@microquant/model/core/i18n/locale';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { timeZoneOptions, zoneFilter } from '../src/language-settings.tsx';
import { LOCALE_KEY, startLocale } from '../src/locale.ts';
import { click, closeApp, eventually, find, openApp, openSettingsFromSidebar, typeInto } from './app.tsx';

beforeAll(() => {
  startLocale();
});

afterEach(async () => {
  vi.restoreAllMocks();
  closeApp();
  await chooseLocale(ENGLISH);
  localStorage.clear();
});

/** Picks the option that reads `label` in the Select whose test id is `testId`. */
async function pick(testId: string, label: string) {
  const input = await find<HTMLInputElement>(`[data-testid="settings-section"] input[data-testid="${testId}"]`);
  await eventually(async () => {
    if (input.getAttribute('aria-expanded') !== 'true') await click(input);
    expect(input.getAttribute('aria-expanded')).toBe('true');
  });
  const option = await eventually(() => {
    const listbox = document.getElementById(input.getAttribute('aria-controls') ?? '');
    const found = [...(listbox?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])].find((element) => element.textContent === label);
    expect(found, label).toBeDefined();
    return found!;
  });
  await click(option);
}

/** The options the Select whose test id is `testId` lists now. */
function options(testId: string): string[] {
  const listbox = document.getElementById(input(testId).getAttribute('aria-controls') ?? '');
  return [...(listbox?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])].map((element) => element.textContent ?? '');
}

/** The zones the time zone's Select lists now, without Automatic, which a search for the browser's own zone finds too. */
const zones = () => options('time-zone').filter((option) => !option.startsWith('Automatic'));

const input = (testId: string) => document.querySelector<HTMLInputElement>(`[data-testid="settings-section"] input[data-testid="${testId}"]`)!;
const status = () => document.querySelector('[data-section="language"]')?.textContent;

describe('Settings → Language', () => {
  it('starts in English, with the formats of the language and the automatic time zone', async () => {
    await openApp('/~');
    await openSettingsFromSidebar('language');
    await find('[data-testid="settings-section"] h4', 'Language');
    expect(input('language').value).toBe('English');
    expect(input('formats').value).toBe('Same as language');
    expect(input('time-zone').value).toMatch(/^Automatic \(.+\)$/);
    expect(status()).toContain('English');
  });

  it('applies each choice at once, and keeps it in this browser', async () => {
    await openApp('/~');
    await openSettingsFromSidebar('language');
    // The browser's zone as the field names it, under its current name: Asia/Kolkata where the
    // runtime says Asia/Calcutta
    await find('[data-testid="settings-section"] input[data-testid="time-zone"]');
    const browserZone = /^Automatic \((.+)\)$/.exec(input('time-zone').value)![1];
    await pick('formats', 'Deutsch (Schweiz)');
    const section = await find('[data-testid="settings-section"]');
    // The group separator is the runtime's ICU data's: ’ or '
    await eventually(() => expect(section.textContent).toContain(new Intl.NumberFormat('de-CH').format(1234567.89)));
    await pick('time-zone', 'Africa/Nairobi');
    await pick('language', 'English (Pseudo-Accents)');
    await eventually(() => expect(document.documentElement.lang).toBe('en-XA'));
    expect(status()).toContain('English (Pseudo-Accents)');
    expect(JSON.parse(localStorage.getItem(LOCALE_KEY)!)).toEqual({ language: 'en-XA', formats: 'de-CH', timeZone: 'Africa/Nairobi' });

    // In the pseudo-locale's words
    await pick('formats', t('Same as language'));
    await pick('time-zone', t('Automatic ({zone})', { zone: browserZone }));
    await pick('language', 'English');
    await eventually(() => expect(JSON.parse(localStorage.getItem(LOCALE_KEY)!)).toEqual(ENGLISH));
  });

  it('marks each language and region with its own language, for a screen reader to read it in that voice', async () => {
    await openApp('/~');
    await openSettingsFromSidebar('language');
    /** The language of each option of the Select whose test id is `testId`, by its text. */
    const languages = async (testId: string) => {
      await eventually(async () => {
        if (input(testId).getAttribute('aria-expanded') !== 'true') await click(input(testId));
        expect(options(testId).length).toBeGreaterThan(1);
      });
      const listbox = document.getElementById(input(testId).getAttribute('aria-controls') ?? '')!;
      return new Map(
        [...listbox.querySelectorAll<HTMLElement>('[role="option"]')].map((option) => [option.textContent, option.querySelector('[lang]')?.getAttribute('lang')])
      );
    };
    const named = await languages('language');
    expect(named.get('Deutsch')).toBe('de');
    expect(named.get('Français')).toBe('fr');
    expect(named.get('English')).toBe('en');
    // The chosen one keeps its check
    const listbox = document.getElementById(input('language').getAttribute('aria-controls') ?? '')!;
    expect(listbox.querySelector('[aria-selected="true"] svg')).not.toBeNull();
    await click(input('language'));

    const regions = await languages('formats');
    expect(regions.get('Deutsch (Schweiz)')).toBe('de-CH');
    expect(regions.get('Deutsch (Österreich)')).toBe('de-AT');
    expect(regions.get('Same as language')).toBeUndefined();
    expect(input('formats').getAttribute('lang')).toBeNull();
    await click(input('formats'));

    await pick('formats', 'Deutsch (Schweiz)');
    await eventually(() => expect(input('formats').getAttribute('lang')).toBe('de-CH'));
  });

  it('offers UTC, and the zones under their current names, whatever the browser lists', async () => {
    vi.spyOn(Intl, 'supportedValuesOf').mockReturnValue(['Asia/Calcutta', 'Europe/Kiev', 'Europe/Paris']);
    expect(timeZoneOptions()).toEqual(['UTC', 'Asia/Kolkata', 'Europe/Kyiv', 'Europe/Paris']);
    // A zone chosen under its old name, or one the browser doesn't list, is still a choice
    expect(timeZoneOptions('Asia/Calcutta')).toEqual(['UTC', 'Asia/Kolkata', 'Europe/Kyiv', 'Europe/Paris']);
    expect(timeZoneOptions('Etc/GMT+5')).toEqual(['UTC', 'Asia/Kolkata', 'Etc/GMT+5', 'Europe/Kyiv', 'Europe/Paris']);

    await openApp('/~');
    await openSettingsFromSidebar('language');
    await pick('time-zone', 'UTC');
    await eventually(() => expect(JSON.parse(localStorage.getItem(LOCALE_KEY)!)).toMatchObject({ timeZone: 'UTC' }));
    const noon = dateTimeFormat({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(Date.UTC(2026, 0, 15, 12, 30));
    expect(noon).toBe('12:30');
  });

  it('finds the India zone by its current name, and selects a zone stored under its old name', async () => {
    await chooseLocale({ ...ENGLISH, timeZone: 'Asia/Calcutta' });
    await openApp('/~');
    await openSettingsFromSidebar('language');
    await find('[data-testid="settings-section"] input[data-testid="time-zone"]');
    expect(input('time-zone').value).toBe('Asia/Kolkata');

    await chooseLocale(ENGLISH);
    await eventually(() => expect(input('time-zone').value).toMatch(/^Automatic/));
    // Mantine takes a change to an input that isn't focused for autofill
    input('time-zone').focus();
    await typeInto(input('time-zone'), 'Kolkata');
    await eventually(() => expect(zones()).toEqual(['Asia/Kolkata']));
    await typeInto(input('time-zone'), 'Kyiv');
    await eventually(() => expect(zones()).toEqual(['Europe/Kyiv']));
  });

  it('finds a zone by its city written with spaces, as with the underscore', async () => {
    await chooseLocale(ENGLISH);
    await openApp('/~');
    await openSettingsFromSidebar('language');
    await find('[data-testid="settings-section"] input[data-testid="time-zone"]');
    input('time-zone').focus();
    await typeInto(input('time-zone'), 'new york ');
    await eventually(() => expect(zones()).toEqual(['America/New_York']));
    await typeInto(input('time-zone'), 'Hong Kong');
    await eventually(() => expect(zones()).toEqual(['Asia/Hong_Kong']));
    await typeInto(input('time-zone'), 'america/new_y');
    await eventually(() => expect(zones()).toEqual(['America/New_York']));
  });

  it('keeps at most the limit of the zones the search finds', () => {
    const options = ['America/New_York', 'Europe/London', 'Europe/Paris'].map((zone) => ({ value: zone, label: zone }));
    expect(zoneFilter({ options, search: 'europe', limit: 1 })).toEqual([options[1]]);
    expect(zoneFilter({ options, search: '', limit: Infinity })).toEqual(options);
  });
});

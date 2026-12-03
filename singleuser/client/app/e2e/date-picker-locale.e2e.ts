// The Date Picker Brick's calendar in German: its month and weekday names come from dayjs'
// German locale, which loads with the German catalog, its weeks start on Monday, and its field
// writes the picked day in German formats.
import type { Page } from '@playwright/test';
import { LOCALE_KEY } from '../src/locale-key.ts';
import { expect, test } from './fixtures.ts';

/** Chooses German, with Germany's formats, before the app's first page loads. */
async function inGerman(page: Page): Promise<void> {
  await page.context().addInitScript(
    ([key, choice]) => localStorage.getItem(key) === null && localStorage.setItem(key, choice),
    [LOCALE_KEY, JSON.stringify({ language: 'de', formats: 'de-DE', timeZone: null })] as const,
  );
}

test('a Date Picker shows its calendar in German, from Monday, and writes the day picked in German formats', async ({ page }) => {
  await inGerman(page);
  await page.goto('/dagboards/_new');
  await page.locator('[data-first-app="offer"]').getByRole('button', { name: 'Nicht jetzt' }).click();
  await page.locator('[data-tip-set="dagboard-edit"]').getByRole('button', { name: 'Keine Tipps mehr zeigen' }).click();
  await page.locator('[data-tour="dagboard-add-floating"]').click();
  await page.locator('[data-tour="dagboard-add-input"]').click();
  await page.locator('[data-tour="input-widget-card-date-picker"]').click();
  const save = page.locator('[data-tour="node-editor-save-button"]');
  await save.click();
  await expect(save).toHaveCount(0);
  // Its field takes a day once Edit is off
  await page.getByRole('button', { name: 'Bearbeiten', pressed: true }).click();

  const field = page.getByPlaceholder('Datum');
  await field.click();
  // Today in the page's time zone, which the calendar opens on: the test runner's time zone can be
  // in another month for hours around a month's first day
  const today = await page.evaluate(() => {
    const now = new Date();
    return { month: now.getMonth() + 1, year: now.getFullYear(), header: new Intl.DateTimeFormat('de', { month: 'long', year: 'numeric' }).format(now) };
  });
  await expect(page.locator('.mantine-DatePicker-calendarHeaderLevel')).toHaveText(today.header);
  await expect(page.locator('.mantine-DatePicker-weekday')).toHaveText(['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']);
  await page.locator('.mantine-DatePicker-day:not([data-outside])', { hasText: /^15$/ }).click();
  const day = `15.${String(today.month).padStart(2, '0')}.${today.year}`;
  await expect(field).toHaveValue(day);
});

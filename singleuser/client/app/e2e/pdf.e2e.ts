// A dagboard's PDF through the browser's print, in Chromium, whose page.pdf() lays the page out for
// print as its print dialog does: each sample's report, as the Share dialog's PDF tab lays it out
// and prints it, and a sample as the screen shows it, on the paper and orientation
// picked in the tab. The charts fill their widgets, the PDF is on its paper, has the widgets' titles and
// each page's footer as text, which a reader can select, and draws the charts as paths, with no
// images. Each PDF is attached to the test's report. Asked for from a dark screen, either prints in the
// light theme. And the report's layout, to edit, which the PDF tab opens too, from the
// right-click menu's Share… as well. The report's PDF has its Page Setup's header and footer
// on every page.
import { SAMPLES } from '@microquant/samples';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { Page } from '@playwright/test';
import { computed, expect, openSample, test } from './fixtures.ts';

/** Opens the toolbar's Share, on its PDF tab. */
async function openPdf(page: Page) {
  await page.locator('[data-tour="dagboard-toolbar-share"]').click();
  await page.locator('[data-tour="share-dialog-pdf"]').click();
}

/** The operators that paint an image. */
const IMAGE_OPS = new Set([
  OPS.paintImageXObject,
  OPS.paintImageXObjectRepeat,
  OPS.paintInlineImageXObject,
  OPS.paintInlineImageXObjectGroup,
  OPS.paintImageMaskXObject,
  OPS.paintImageMaskXObjectRepeat,
  OPS.paintImageMaskXObjectGroup,
  OPS.paintSolidColorImageMask,
]);

/** A PDF's page: its size in points, its text's words, and how many paths and images it draws. */
interface PdfPage {
  size: number[];
  words: string;
  paths: number;
  images: number;
}

/**
 * Stubs the print dialog, which page.pdf() stands in for, to mark the page once it's asked for, with
 * the color scheme the page shows then.
 */
async function stubPrint(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.print = () => document.body.setAttribute('data-printed', document.documentElement.getAttribute('data-mantine-color-scheme') ?? '');
  });
}

/** Checks that each chart fills its widget, which is the size it prints at. */
async function expectChartsFillWidgets(page: Page): Promise<void> {
  // ECharts' drawings, each two elements inside its widget's chart, read in one go:
  // the charts start again once the report has printed, so a locator's elements may have left
  const charts = await page.evaluate(() =>
    [...document.querySelectorAll('[_echarts_instance_] > div > svg')].map((svg) => [
      Number(svg.getAttribute('width')),
      svg.parentElement!.parentElement!.clientWidth,
    ]),
  );
  expect(charts.length).toBeGreaterThan(0);
  for (const [width, widget] of charts) {
    expect(Math.abs(width! - widget!), `a chart ${width}px wide in a widget ${widget}px wide`).toBeLessThanOrEqual(1);
    expect(width).toBeGreaterThan(200);
  }
}

/** Checks a PDF of `sample` with `titles`: its pages' size, footer, titles as text, and no images. */
function expectPdf(pages: PdfPage[], size: number[], sample: { id: string }, titles: string[]): void {
  expect(pages.map((page) => page.size.map(Math.round))).toEqual(pages.map(() => size));
  for (const page of pages) {
    expect(page.words).toContain(words(`${sample.id} · Results of`));
    expect(page.words).toContain(words('Made with dagboard.ai'));
  }
  const text = pages.map((page) => page.words).join(' ');
  for (const title of titles) {
    expect(text).toContain(words(title));
  }
  expect(pages.map(({ images }) => images)).toEqual(pages.map(() => 0));
  expect(pages.reduce((sum, { paths }) => sum + paths, 0)).toBeGreaterThan(100);
}

/** A text's words, without the punctuation that the PDF's fonts may not map back to text. */
const words = (text: string): string => (text.match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');

async function readPdf(pdf: Buffer): Promise<PdfPage[]> {
  const loading = getDocument({ data: new Uint8Array(pdf) });
  const doc = await loading.promise;
  const pages: PdfPage[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const { items } = await page.getTextContent();
    const { fnArray } = await page.getOperatorList();
    pages.push({
      size: page.view,
      words: words(items.map((item) => ('str' in item ? item.str : '')).join(' ')),
      paths: fnArray.filter((op) => op === OPS.constructPath).length,
      images: fnArray.filter((op) => IMAGE_OPS.has(op)).length,
    });
  }
  await loading.destroy();
  return pages;
}

test.describe("a report's PDF", () => {
  test.skip(({ browserName }) => browserName !== 'chromium', "page.pdf() is Chromium's");
  // US Letter, landscape: the report's paper in the US for a dagboard with no page setup of its own,
  // and the samples' web APIs with their recorded answers
  test.use({ locale: 'en-US', sampleHosts: true });

  for (const sample of SAMPLES) {
    test(`of ${sample.id} has its titles and footer as text, and its charts as paths`, async ({ page }, testInfo) => {
      await openSample(page, sample.file);
      await computed(page);
      const titles = await page.locator('[data-tour^="viz-widget-"] h4').allTextContents();
      expect(titles.length).toBeGreaterThan(0);

      // Share's PDF tab lays the dagboard out as its report, and prints it once it's ready
      await stubPrint(page);
      await openPdf(page);
      await page.locator('[data-tour="pdf-dialog-report"]').click();
      await page.locator('body[data-printed]').waitFor({ state: 'attached' });
      // Each title shows whole, where a card on screen cuts a long one to a line
      const cut = await page
        .locator('[data-tour^="viz-widget-"] h4')
        .evaluateAll((h4s) => h4s.filter((h4) => getComputedStyle(h4).webkitLineClamp !== 'none').map((h4) => h4.textContent));
      expect(cut).toEqual([]);
      // Each chart fills its widget as the report lays it out
      await expectChartsFillWidgets(page);
      const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
      await testInfo.attach(`${sample.file}.pdf`, { body: pdf, contentType: 'application/pdf' });

      expectPdf(await readPdf(pdf), [0, 0, 792, 612], sample, titles);
    });
  }
});

test.describe("a report's PDF with its Page Setup's header and footer", () => {
  test.skip(({ browserName }) => browserName !== 'chromium', "page.pdf() is Chromium's");
  test.use({ locale: 'en-US' });
  const sample = SAMPLES.find(({ id }) => id === 'Portfolio and PnL')!;

  test('has them on every page, with their placeholders filled in', async ({ page }, testInfo) => {
    await openSample(page, sample.file);
    await computed(page);

    await openPdf(page);
    await page.locator('[data-tour="pdf-dialog-edit-report"]').click();
    await page.getByRole('button', { name: 'Page Setup' }).click();
    await page.getByRole('button', { name: 'Header', exact: true }).click();
    await page.getByRole('combobox', { name: 'Header Left' }).fill('ZZHEADERLEFT ${dashboardName}');
    await page.getByRole('button', { name: 'Footer', exact: true }).click();
    await page.getByRole('combobox', { name: 'Footer Right' }).fill('ZZFOOTERRIGHT');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.locator('.report-print-header')).toHaveCount(1);

    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    await testInfo.attach(`${sample.file}-page-setup.pdf`, { body: pdf, contentType: 'application/pdf' });
    const pages = await readPdf(pdf);
    expect(pages.length).toBeGreaterThan(1);
    for (const { words: text } of pages) {
      expect(text).toContain(words(`ZZHEADERLEFT ${sample.id}`));
      expect(text).toContain('ZZFOOTERRIGHT');
      expect(text).toContain(words(`${sample.id} · Results of`));
    }
  });
});

test.describe('a PDF of the layout on screen', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', "page.pdf() is Chromium's");
  test.use({ locale: 'en-US' });
  // A sample with charts and a table
  const sample = SAMPLES.find(({ id }) => id === 'Portfolio and PnL')!;

  for (const { paper, orientation, size } of [
    { paper: 'A4', orientation: 'Portrait', size: [0, 0, 595, 842] },
    { paper: 'LETTER', orientation: 'Landscape', size: [0, 0, 792, 612] },
  ]) {
    test(`on ${paper}, ${orientation.toLowerCase()}, has its titles and footer as text, and its charts as paths`, async ({ page }, testInfo) => {
      await openSample(page, sample.file);
      await computed(page);
      const titles = await page.locator('[data-tour^="viz-widget-"] h4').allTextContents();
      expect(titles.length).toBeGreaterThan(0);

      // Share's PDF tab prints the layout on screen, which it leaves as it is
      await stubPrint(page);
      await openPdf(page);
      await page.locator('[data-tour="pdf-dialog-paper"]').selectOption(paper);
      await page.locator('[data-tour="pdf-dialog-orientation"]').getByText(orientation, { exact: true }).click();
      await page.locator('[data-tour="pdf-dialog-save"]').click();
      await page.locator('body[data-printed]').waitFor({ state: 'attached' });
      expect(new URL(page.url()).searchParams.get('layout')).not.toBe('report');
      await expect(page.locator('[data-tour="dagboard-toolbar"]')).toBeVisible();
      // Each chart keeps the size it has on screen, which the print scales to the page
      await expectChartsFillWidgets(page);
      const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
      await testInfo.attach(`${sample.file}-${paper}-${orientation}.pdf`, { body: pdf, contentType: 'application/pdf' });

      expectPdf(await readPdf(pdf), size, sample, titles);
    });
  }
});

// The light theme, on white paper, which the print shows as soon as the dagboard's layout for it does,
// rather than after it has printed
test.describe('a PDF asked for from a dark screen', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', "page.pdf() is Chromium's");
  test.use({ locale: 'en-US', colorScheme: 'dark' });
  const sample = SAMPLES.find(({ id }) => id === 'Portfolio and PnL')!;

  test('prints the report in the light theme', async ({ page }) => {
    await openSample(page, sample.file);
    await computed(page);
    await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', 'dark');
    await stubPrint(page);
    await openPdf(page);
    await page.locator('[data-tour="pdf-dialog-report"]').click();
    await expect(page.locator('body')).toHaveAttribute('data-printed', 'light');
  });

  test('prints the layout on screen in the light theme', async ({ page }) => {
    await openSample(page, sample.file);
    await computed(page);
    await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', 'dark');
    await stubPrint(page);
    await openPdf(page);
    await page.locator('[data-tour="pdf-dialog-save"]').click();
    await expect(page.locator('body')).toHaveAttribute('data-printed', 'light');
  });
});

test.describe("the report's layout", () => {
  test("is Share's: the right-click menu's Share… opens its PDF tab, whose Edit report layout opens the report with its Page Setup", async ({ page }) => {
    await openSample(page, SAMPLES[0]!.file);
    await computed(page);

    await page.locator('#dashboard-root').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Share…' }).click();
    // On PDF, though the dialog has Link too
    await expect(page.locator('[data-tour="share-dialog-link"]')).toBeVisible();
    await expect(page.locator('[data-tour="share-dialog-pdf"]')).toHaveAttribute('aria-selected', 'true');
    await page.locator('[data-tour="pdf-dialog-edit-report"]').click();
    await expect(page.getByRole('button', { name: 'Page Setup' })).toBeVisible();
    expect(new URL(page.url()).searchParams.get('layout')).toBe('report');
    await expect(page.locator('[data-tour="dagboard-toolbar"]')).toBeHidden();
  });
});

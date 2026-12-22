// The Settings dialog in a browser, where jsdom has no layout: it keeps one height from
// section to section, 640 px or the window less its margins, and fills a phone's screen; and in
// every section no text or icon sits on another, on a desktop and on a phone, in light and dark.
// So Appearance's theme has no icon on top of its Light option's, and the dialog's height
// doesn't follow the open section. Its border, the theme's for every dialog, outlines it against
// the dimmed page in both schemes.
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

const DESKTOP = { width: 1440, height: 960 };
const PHONE = { width: 390, height: 844 };

/** Opens the Settings dialog from the sidebar's gear, and gives the labels of the sections it lists. */
async function openSettings(page: Page): Promise<string[]> {
  await page.getByTestId('sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  const links = page.getByRole('navigation', { name: 'Settings sections' }).locator('[data-section]');
  await expect(links.first()).toBeVisible();
  return links.locator('.mantine-NavLink-label').allTextContents();
}

/** Shows the section labelled `label`, which the list opens. */
async function showSection(page: Page, label: string): Promise<Locator> {
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: new RegExp(`^${label}`) }).click();
  const section = page.getByTestId('settings-section');
  await expect(section.getByRole('heading', { name: label, exact: true })).toBeVisible();
  return section;
}

/** The dialog's height, as drawn, to the pixel: WebKit lays out in 64ths of one (843.98 for 844). */
async function dialogHeight(page: Page): Promise<number> {
  return Math.round((await page.locator('.mantine-Modal-content').boundingBox())!.height);
}

/**
 * The pairs of texts and icons in `section` whose boxes overlap, by their text or icon, where none
 * should. A text's box is its own, not its element's, so a label beside a control counts only
 * where its letters are; an icon's is its svg's.
 */
function overlaps(section: Locator): Promise<string[]> {
  return section.evaluate((root) => {
    // Each box with what it's of: a text's lines are boxes of one text, which may touch
    const boxes: { name: string; rect: DOMRect; of: Node }[] = [];
    const visible = (element: Element) => {
      const style = getComputedStyle(element);
      return style.visibility !== 'hidden' && Number(style.opacity) > 0;
    };
    // A screen reader's text, such as Settings → AI's hidden "Source", is clipped to a box of a
    // pixel, though its letters' boxes run on past it
    const screenReaderOnly = (element: Element) => {
      const { width, height } = element.getBoundingClientRect();
      return width <= 1 && height <= 1 && getComputedStyle(element).overflow === 'hidden';
    };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim();
      const parent = node.parentElement;
      if (!text || !parent || !visible(parent) || screenReaderOnly(parent)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (rect.width > 0 && rect.height > 0) boxes.push({ name: `"${text}"`, rect, of: node });
      }
    }
    for (const svg of root.querySelectorAll('svg')) {
      const rect = svg.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0 && visible(svg)) {
        // Named by the text it goes with, such as the option it marks
        const by = (svg.closest('label, button, a') ?? svg.parentElement?.parentElement)?.textContent?.trim();
        boxes.push({ name: `the icon of "${by}"`, rect, of: svg });
      }
    }
    // A pixel's touch is antialiasing, not an overlap
    const apart = (a: DOMRect, b: DOMRect) =>
      a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1;
    const found: string[] = [];
    boxes.forEach((a, i) =>
      boxes.slice(i + 1).forEach((b) => {
        if (a.of !== b.of && !apart(a.rect, b.rect)) found.push(`${a.name} on ${b.name}`);
      }),
    );
    return found;
  });
}

test('Settings keeps one height from section to section: 640 px, or the window less its margins, and a phone’s whole screen', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/~');
  const sections = await openSettings(page);
  expect(sections).toEqual(['Home', 'AI', 'Privacy', 'Language', 'Storage', 'Sources', 'Environments', 'Appearance']);

  for (const name of sections) {
    await showSection(page, name);
    expect(await dialogHeight(page), name).toBe(640);
  }

  // A shorter window: the window less the dialog's margins, the same for every section
  await page.setViewportSize({ width: DESKTOP.width, height: 600 });
  const heights = new Set<number>();
  for (const name of sections) {
    await showSection(page, name);
    heights.add(await dialogHeight(page));
  }
  expect([...heights]).toHaveLength(1);
  const box = (await page.locator('.mantine-Modal-content').boundingBox())!;
  expect(box.y).toBeGreaterThan(0);
  expect(box.y + box.height).toBeLessThan(600);
  // The dialog itself doesn't scroll, its border included: the open section scrolls inside
  const content = page.locator('.mantine-Modal-content');
  expect(await content.evaluate((element) => element.scrollHeight - element.clientHeight)).toBe(0);

  // A phone: the whole screen, the list's and each section's
  await page.setViewportSize(PHONE);
  const back = page.getByRole('button', { name: 'Back', exact: true });
  await back.click();
  expect(await dialogHeight(page)).toBe(PHONE.height);
  for (const name of sections) {
    await showSection(page, name);
    expect(await dialogHeight(page), name).toBe(PHONE.height);
    await back.click();
  }
});

test('nothing overlaps in any Settings section, on a desktop and a phone, in light and dark', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/~');
  const sections = await openSettings(page);
  const appearance = await showSection(page, 'Appearance');
  // The theme's label is above its options, not beside them
  const label = await appearance.getByText('Theme', { exact: true }).boundingBox();
  const options = await appearance.locator('.mantine-SegmentedControl-root').boundingBox();
  expect(label!.y + label!.height).toBeLessThanOrEqual(options!.y);

  const back = page.getByRole('button', { name: 'Back', exact: true });
  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    const phone = viewport === PHONE;
    // On a phone, the list and the section take turns. The section shown last stays open, with its
    // Back, once the dialog has the phone's layout, a render after the resize: waited for, not checked
    if (phone) await back.click();
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      for (const name of sections) {
        const section = await showSection(page, name);
        expect(await overlaps(section), `${name} at ${viewport.width} px in ${colorScheme}`).toEqual([]);
        if (phone) await back.click();
      }
    }
  }
});

test("Settings has the theme's dialog outline, a line just outside its edge against the dimmed page, in light and dark", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/~');
  await openSettings(page);
  const dialog = page.locator('.mantine-Modal-content');
  // The app's grey 4 in light and grey 6 in dark, not the paler border every Paper takes, which a
  // dialog's content is
  for (const [colorScheme, color] of [['light', 'rgb(203, 214, 217)'], ['dark', 'rgb(99, 117, 124)']] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(dialog).toHaveCSS('outline-width', '1px');
    await expect(dialog).toHaveCSS('outline-style', 'solid');
    await expect(dialog).toHaveCSS('outline-offset', '0px');
    await expect(dialog).toHaveCSS('outline-color', color);
  }
});

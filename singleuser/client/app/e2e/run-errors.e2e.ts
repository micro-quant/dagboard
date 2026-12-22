// A failed run on the release, each in its own browser and a new, empty context: a run
// with one failing brick, whose wires carry its state and whose box, wire and error details open
// the side panel, and the error banner's Show in graph, in edit mode too. The
// fixtures check that no request leaves the origin.
import type { Locator } from '@playwright/test';
import { expect, openSample, test } from './fixtures.ts';
import { showView } from './helpers.ts';

test("a run with one failing brick draws its wire red, says so, and its box, its wire or the error's details show its error and logs, where a done wire shows its value", async ({ page }) => {
  await page.goto('/~');
  await page.getByRole('link', { name: 'DIY from scratch' }).click();
  await page.locator('[data-first-app="offer"]').getByRole('button', { name: 'Not now' }).click();
  await page.locator('[data-tip-set="dagboard-edit"]').getByRole('button', { name: "Don't show tips" }).click();
  const menu = page.locator('[data-tour="dagboard-add-menu"]').getByRole('menuitem');
  const plus = page.locator('[data-tour="dagboard-add-floating"]');
  const editor = page.getByRole('dialog').filter({ has: page.locator('[data-tour="node-editor-save-button"]') });
  const link = async (slot: string, source: string | RegExp) => {
    await editor.locator(`[data-tour="input-slot-connector-${slot}"]`).click();
    await page.getByRole('option', { name: source }).click();
  };
  const save = async () => {
    await editor.locator('[data-tour="node-editor-save-button"]').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  // The first item named `kind`: Viz Brick comes before Viz Brick in a new panel
  const add = async (kind: 'Input Brick' | 'Logic Brick' | 'Viz Brick') => {
    await plus.click();
    await menu.filter({ hasText: kind }).first().click();
  };
  const brick = async (id: string) => {
    await add('Logic Brick');
    await page.getByRole('dialog', { name: 'Select Logic Brick' }).getByPlaceholder('Logic Brick ID').fill(id);
    await page.getByRole('option', { name: new RegExp(id.replace('.', '\\.')) }).click();
  };
  const chart = async (label: string, source: RegExp) => {
    await add('Viz Brick');
    await page.locator('[data-tour="input-widget-card-text-output"]').click();
    await editor.getByPlaceholder('Label').fill(label);
    await link('', source);
    await save();
  };

  // Words, upper-cased into Shout, and the library's brick that fails on purpose, into Boom
  await add('Input Brick');
  await page.locator('[data-tour="input-widget-card-text-input"]').click();
  await editor.getByPlaceholder('Label').fill('Words');
  await save();
  await brick('txt.uppercase');
  await link('txt', 'Words');
  await save();
  await chart('Shout', /txt\.uppercase/);
  await brick('exceptions.basic');
  await save();
  await chart('Boom', /exceptions\.basic/);
  await page.locator('[data-tour="dagboard-toolbar-edit"]').click();
  const words = page.getByRole('textbox', { name: 'Words' });
  await words.fill('hello');
  await words.press('Enter');
  await expect(page.locator('[data-tour^="viz-widget-"]').filter({ hasText: 'Shout' })).toContainText('HELLO');

  // The error's details open the panel on the failed brick, with its error and both its logs
  const panel = page.locator('[data-tour="dagboard-inspect-panel"] .mantine-Drawer-content');
  const state = panel.locator('[data-tour="inspect-state"]');
  await page.locator('[data-tour="dagboard-error-details-button"]').click();
  // titled by the brick's name, as its box is, not its function id (follow-up to)
  await expect(panel.locator('[data-tour="inspect-title"]')).toHaveText('basic');
  await expect(state).toHaveAttribute('data-state', 'failed');
  await expect(state).toHaveText(/^Failed in \d+\.\ds$/);
  await expect(panel).toContainText('Basic Exception');
  await expect(panel).toContainText('stdout log');
  await expect(panel).toContainText('stderr log');
  // Closed, so it covers none of the graph for the next click
  const close = async () => {
    await panel.getByRole('button', { name: 'Close' }).click();
    await expect(panel).toHaveCount(0);
  };
  await close();

  // In the graph, its wire is red and says so, and the others are done; it and the chart it feeds
  // are failed, and no box has a badge
  await showView(page, 'Split');
  const graph = page.locator('[data-tour="dagboard-graph"]');
  const wires = (state: string) => graph.locator('[data-wire-id]').filter({ has: page.locator(`[data-wire-state="${state}"]`) });
  await expect(wires('failed')).toHaveCount(1);
  await expect(wires('failed').locator('title')).toHaveText('Failed');
  await expect(wires('done')).toHaveCount(2);
  const box = (label: string) => graph.locator(`[data-tour="graph-node"][aria-label="${label}"]`);
  const failed = box('basic, Logic Brick, Failed');
  await expect(failed).toHaveAttribute('data-run-state', 'failed');
  await expect(box('Boom, Chart, Failed')).toHaveAttribute('data-run-state', 'failed');
  await expect(page.locator('[data-tour="dagboard-run-details-button"]')).toHaveCount(0);

  // Its box shows the same; its wire says it carried nothing
  await failed.click();
  await expect(panel).toContainText('Basic Exception');
  await close();
  // A straight wire's box has no height, which Playwright reads as hidden, so the pointer clicks its
  // middle itself, where the wire's wide, transparent path takes the click
  const clickWire = async (wire: Locator) => {
    const middle = await wire.locator('path[stroke="transparent"]').evaluate((path) => {
      const box = path.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    });
    await page.mouse.click(middle.x, middle.y);
  };
  await clickWire(wires('failed'));
  await expect(panel).toContainText('Wire');
  await expect(panel).toContainText('Its source failed, so it carried nothing.');
  await close();

  // A done wire: the value it carried, read-only, which downloads
  await clickWire(wires('done').last());
  await expect(state).toHaveText('Done');
  const value = panel.locator('[data-tour="inspect-value"]');
  await expect(value.locator('input, textarea').first()).toHaveValue(/hello|HELLO/);
  await expect(value.locator('input, textarea').first()).not.toBeEditable();
  const download = page.waitForEvent('download');
  await value.getByRole('button', { name: /^Download/ }).click();
  expect((await download).suggestedFilename()).toMatch(/\.json$/);
});

test("the error banner's Show in graph opens the split on the failed brick, selected, in view with its input, pulsing once, with its details, and its line in the banner does the same in edit mode's graph", async ({ page }) => {
  await openSample(page, 'sql-on-sample-data');
  await page.locator('[data-tip-set="dagboard-view"]').getByRole('button', { name: 'Got it' }).click();
  // A query on a table the database hasn't, so the SQL brick fails
  const query = page.getByRole('textbox', { name: 'Query' });
  await query.fill('SELECT * FROM no_such_table');
  await query.press('Enter');
  const show = page.locator('[data-tour="dagboard-error-graph-button"]');
  await expect(show).toBeVisible({ timeout: 120_000 });
  await expect(show).toHaveText('Show in graph');

  // The split, its box selected and pulsing once, it and its input in the graph's pane beside its
  // details
  const split = page.locator('[data-tour="dagboard-split"]');
  const pane = page.locator('[data-tour="dagboard-graph-pane"]');
  const graph = pane.locator('[data-tour="dagboard-graph"]');
  const failed = graph.locator('[data-tour="graph-node"][aria-label="query, Link Brick, Failed"]');
  const input = graph.locator('[data-tour="graph-node"][aria-label^="Query, Input"]');
  const panel = page.locator('[data-tour="dagboard-inspect-panel"] .mantine-Drawer-content');
  const state = panel.locator('[data-tour="inspect-state"]');
  const pulse = '[data-tour="graph-node-pulse"]';
  // Each frame, from before the click, since the pulse lasts under a second
  const pulsed = page.waitForFunction((pulse) => document.querySelector(pulse) !== null, pulse, { polling: 'raf' });
  await show.click();
  await expect(split).toHaveAttribute('data-view', 'split');
  await expect(failed).toHaveAttribute('data-shown', 'true');
  await expect(failed).toHaveAttribute('data-linked', 'true');
  await pulsed;
  await expect(page.locator(pulse)).toHaveCount(0);
  // In the graph's pane, left of the run details' panel
  const inPane = async (box: Locator) => {
    const [outer, inner, details] = await Promise.all([pane.boundingBox(), box.boundingBox(), panel.boundingBox()]);
    if (!outer || !inner || !details) return false;
    return inner.x >= outer.x && inner.y >= outer.y
      && inner.x + inner.width <= Math.min(outer.x + outer.width, details.x) && inner.y + inner.height <= outer.y + outer.height;
  };
  await expect(panel.locator('[data-tour="inspect-title"]')).toHaveText('query');
  await expect.poll(() => inPane(failed)).toBe(true);
  await expect.poll(() => inPane(input)).toBe(true);
  await expect(state).toHaveAttribute('data-state', 'failed');
  await expect(panel).toContainText('no such table');
  // A click in the graph ends the selection
  await panel.getByRole('button', { name: 'Close' }).click();
  await expect(panel).toHaveCount(0);
  await graph.locator('[data-tour="graph-view-pane"]').click({ position: { x: 5, y: 5 } });
  await expect(failed).not.toHaveAttribute('data-shown', 'true');

  // In edit mode, its line in the banner opens edit mode's graph, the editor, with the same, and with
  // reduced motion, the ring and no pulse
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await showView(page, 'Dagboard');
  await page.locator('[data-tour="dagboard-toolbar-edit"]').click();
  await page.locator('[data-tour="dagboard-error-node-link"][data-node-id="2"]').click();
  await expect(split).toHaveAttribute('data-view', 'split');
  const editor = pane.locator('[data-tour="graph-node"][data-shown="true"]');
  await expect(editor).toHaveCount(1);
  await expect(editor).toContainText('query');
  await expect(state).toHaveAttribute('data-state', 'failed');
  await expect(panel).toContainText('no such table');
  await expect.poll(() => inPane(editor)).toBe(true);
  await expect(page.locator(pulse)).toHaveCount(0);
});

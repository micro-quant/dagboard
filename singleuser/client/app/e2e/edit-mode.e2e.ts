// Edit mode's flows on the release, each in its own browser and a new, empty context:
// DIY from scratch, its empty state and its one + with its callout to a saved dagboard,
// no unsaved changes on any sample in edit mode until a real change,
// edit mode's one + in each view, from which a node lands in the middle of the graph, and
// a Viz Brick's new panel, its graph's boxes, drawn as view mode's full view draws them,
// and the grid's widgets on its columns, which drag and resize by whole
// columns, with a drop preview that follows the pointer a cell at a time, and
// that drag as they were picked up, scroll the dagboard near its edges, and into another panel or a new one, show they can move on hover, over a grid of dots, and
// glide into their cells. The fixtures check that no request leaves the origin.
import { SAMPLES } from '@microquant/samples';
import type { Locator, Page } from '@playwright/test';
import { expect, openSample, sampleTest, test } from './fixtures.ts';
import { PRICES, showView } from './helpers.ts';

// The + menu's button, and its name
const ADD = 'Add an Input, Logic, Link or Viz Brick';

// Home from the dagboard's toolbar, with no unsaved changes, so leaving asks nothing
async function goHome(page: Page): Promise<void> {
  await page.locator('[data-tour="dagboard-toolbar-home"]').click();
  await expect.poll(() => new URL(page.url()).pathname).toBe('/~');
  await expect(page.getByRole('dialog', { name: 'Unsaved changes' })).toHaveCount(0);
}

test("DIY from scratch, on the first visit, opens an empty dagboard in edit mode, with one +, at the canvas's corner, whose callout its menu closes, and which adds an input, a library brick and a chart, which save as a dagboard", async ({ page }) => {
  await page.goto('/~');
  await page.getByRole('link', { name: 'DIY from scratch' }).click();
  await expect(page).toHaveURL(/\/dagboards\/_new(\?|$)/);
  // The first-app tutorial's offer on the first new dagboard, which first-app.e2e.ts takes
  await page.locator('[data-first-app="offer"]').getByRole('button', { name: 'Not now' }).click();
  await expect(page.locator('[data-tour="dagboard-toolbar-edit"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-tour^="viz-widget-"]')).toHaveCount(0);
  // No edit bar, and nothing to save yet
  await expect(page.locator('[data-tour^="dagboard-edit-mode-"]')).toHaveCount(0);
  const unsaved = page.getByRole('group', { name: 'Unsaved changes' });
  await expect(unsaved).toHaveCount(0);
  // Edit mode's first tip points at the canvas's +; no more tips from here on
  const tips = page.locator('[data-tip-set="dagboard-edit"]');
  await expect(tips).toContainText('The + adds an Input Brick, a Logic Brick that computes, a Link Brick that reads or writes data, or a Viz Brick that shows results.');
  await tips.getByRole('button', { name: "Don't show tips" }).click();
  await expect(tips).toHaveCount(0);

  // The grid's empty state, which points at the page's one +, at the canvas's corner, with a callout
  // beside it that describes it, and no Logic Bricks' ƒx tab
  const empty = page.locator('[data-tour="dagboard-empty"]');
  await expect(empty).toContainText('Start with the + Add button at the bottom right, or ask the assistant');
  await expect(empty.getByRole('button', { name: 'Ask the assistant' })).toBeVisible();
  await expect(page.locator('[data-tour="dagboard-bricks-tab"]')).toHaveCount(0);
  const plus = page.locator('[data-tour="dagboard-add-floating"]');
  await expect(page.getByRole('button', { name: ADD })).toHaveCount(1);
  await expect(plus).toBeVisible();
  const callout = page.locator('[data-tour="dagboard-first-brick"]');
  const first = 'Add your first brick: an Input, Logic, Link or Viz Brick';
  await expect(callout).toBeVisible();
  await expect(callout).toHaveText(first);
  await expect(plus).toHaveAccessibleDescription(first);
  const [c, p] = [(await callout.boundingBox())!, (await plus.boundingBox())!];
  expect(c.y + c.height).toBeLessThanOrEqual(p.y);
  expect(p.y - (c.y + c.height)).toBeLessThan(30);
  expect(c.x).toBeLessThan(p.x + p.width / 2);
  expect(c.x + c.width).toBeGreaterThan(p.x + p.width / 2);

  // Edit off, it has no +, and offers Edit instead, as the toolbar's
  const edit = page.locator('[data-tour="dagboard-toolbar-edit"]');
  await edit.click();
  await expect(edit).toHaveAttribute('aria-pressed', 'false');
  await expect(empty).toContainText('This dagboard is empty. Turn on Edit to add bricks');
  await expect(page.getByRole('button', { name: ADD })).toHaveCount(0);
  await expect(callout).toHaveCount(0);
  await empty.getByRole('button', { name: 'Edit' }).click();
  await expect(edit).toHaveAttribute('aria-pressed', 'true');
  await expect(callout).toBeVisible();

  // The +'s menu closes the callout, which doesn't come back for this dagboard
  const menu = page.locator('[data-tour="dagboard-add-menu"]').getByRole('menuitem');
  await plus.click();
  await expect(callout).toHaveCount(0);
  // and Learn more, on the docs' page on bricks
  await expect(menu).toHaveText([/^Input Brick/, /^Logic Brick/, /^Link Brick/, /^Viz Brick/, /^Viz Brick in a new panel/, 'Learn more about Logic and Link Bricks']);
  await menu.nth(1).click();
  await expect(page.getByRole('dialog', { name: 'Select Logic Brick' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(callout).toHaveCount(0);
  // Link Brick's picker, while the user has no Link Brick, offers to make one, on Make's Link Brick,
  // or to browse the examples'
  await plus.click();
  await menu.nth(2).click();
  const links = page.getByRole('dialog', { name: 'Select Link Brick' });
  await links.getByRole('button', { name: "Browse the examples' Link Bricks" }).click();
  await expect(page.getByRole('option', { name: /frankfurter\.fx_ts/ })).toBeVisible();
  await expect(page.getByRole('option', { name: /txt\.uppercase/ })).toHaveCount(0);
  // Escape closes the picker with its list
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await plus.click();
  await menu.nth(2).click();
  await links.getByRole('button', { name: 'Make a Link Brick' }).click();
  // Make is on Link Brick once the picker has closed, with the focus on its choice, and Escape
  // closes it
  await expect(links).toHaveCount(0);
  const make = page.getByRole('radiogroup', { name: 'What to make' });
  const choice = make.getByRole('radio', { checked: true });
  await expect(choice).toHaveAttribute('data-make', 'link');
  await expect(choice).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(make).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // The editor of what the + adds, whose Save adds it
  const editor = page.getByRole('dialog').filter({ has: page.locator('[data-tour="node-editor-save-button"]') });
  const link = async (slot: string, source: string | RegExp) => {
    await editor.locator(`[data-tour="input-slot-connector-${slot}"]`).click();
    await page.getByRole('option', { name: source }).click();
  };
  const save = async () => {
    await editor.locator('[data-tour="node-editor-save-button"]').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };

  // An input, from the canvas's +
  await plus.click();
  await menu.filter({ hasText: 'Input Brick' }).click();
  await page.locator('[data-tour="input-widget-card-text-input"]').click();
  await editor.getByPlaceholder('Label').fill('Words');
  await save();
  await expect(page.getByRole('textbox', { name: 'Words' })).toBeVisible();
  await expect(unsaved).toBeVisible();

  // A library brick that reads it, from the canvas's + too
  await plus.click();
  await menu.filter({ hasText: 'Logic Brick' }).click();
  const picker = page.getByRole('dialog', { name: 'Select Logic Brick' });
  await picker.getByPlaceholder('Logic Brick ID').fill('uppercase');
  await page.getByRole('option', { name: /txt\.uppercase/ }).click();
  await link('txt', 'Words');
  await save();
  await expect(page.locator('[data-tour="dagboard-bricks-tab"]')).toHaveCount(1);

  // And a chart of its answer, from the canvas's + too
  await plus.click();
  await page.locator('[data-tour="dagboard-add-viz"]').click();
  await page.locator('[data-tour="input-widget-card-text-output"]').click();
  await editor.getByPlaceholder('Label').fill('Shout');
  await link('', /txt\.uppercase/);
  await save();
  const chart = page.locator('[data-tour^="viz-widget-"]').filter({ hasText: 'Shout' });
  await expect(chart).toBeVisible();

  // Edit off shows the dagboard as it will be saved, computed with its changes, which stay unsaved,
  // and its input, which edit mode disables, recomputes it
  await page.locator('[data-tour="dagboard-toolbar-edit"]').click();
  await expect(page.locator('[data-tour="dagboard-toolbar-edit"]')).toHaveAttribute('aria-pressed', 'false');
  await expect(unsaved).toBeVisible();
  const words = page.getByRole('textbox', { name: 'Words' });
  await expect(words).toBeEnabled();
  await words.fill('hello');
  await words.press('Enter');
  await expect(chart).toContainText('HELLO');
  await expect(unsaved).toBeVisible();

  // Save keeps it as a dagboard of its own
  await unsaved.getByRole('button', { name: 'Save' }).click();
  await page.locator('input[data-tour="save-dashboard-name-input"]').fill('Shouting');
  await page.locator('[data-tour="save-dashboard-form-save-button"]').click();
  await expect(page).toHaveURL(/\/dagboards\/Shouting/);
  await expect(unsaved).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Words' })).toBeVisible();
  await expect(chart).toBeVisible();
  await expect(page.locator('[data-tour="dagboard-empty"]')).toHaveCount(0);
});

// Edit on and off on every sample, in six groups of samples, each a test of its own, which the
// shards deal out as they do any other: a visit to each sample computes it, about 25 s each in
// WebKit and 13 s in Chromium, so all of them take 14 minutes in WebKit, more than one shard can
// hold beside its other tests. The daily run alone has them
const SAMPLE_GROUPS = 6;
const GROUP_SIZE = Math.ceil(SAMPLES.length / SAMPLE_GROUPS);

for (let start = 0; start < SAMPLES.length; start += GROUP_SIZE) {
  const group = SAMPLES.slice(start, start + GROUP_SIZE);
  sampleTest(`on the samples from ${group[0]!.id} to ${group.at(-1)!.id}, Edit on and off, in the dagboard, the graph and the split, with a widget dropped back where it was, leaves no unsaved changes, so leaving asks nothing`, { tag: '@daily' }, async ({ page }) => {
    test.setTimeout(group.length * 90_000);
    const edit = page.locator('[data-tour="dagboard-toolbar-edit"]');
    const graph = page.locator('[data-tour="dagboard-toolbar-graph"]');
    const unsaved = page.getByRole('group', { name: 'Unsaved changes' });
    const chart = page.locator('[data-tour^="viz-widget-"]').first();

    for (const [i, sample] of group.entries()) {
      await openSample(page, sample.file);
      if (i === 0) {
        await page.locator('[data-tip-set="dagboard-view"]').getByRole('button', { name: "Don't show tips" }).click();
      }
      await edit.click();
      await expect(edit).toHaveAttribute('aria-pressed', 'true');
      // Dropped where it was, the grid writes every widget's place back. In the middle of the page
      // first: below a tall widget, as Personal health's Form, the chart's top is at the page's bottom
      // edge, where the grid scrolls the page as it drags and drops the chart lower down. Its box
      // comes from the same call that scrolls it into view: Edit mounts the dagboard's tab again,
      // under the tab list it shows, and WebKit's boundingBox() can find no box for the chart just
      // after that, though it's in view
      const box = await chart.evaluate((element) => {
        element.scrollIntoView({ block: 'center' });
        const { x, y, width } = element.getBoundingClientRect();
        return { x, y, width };
      });
      const [x, y] = [box.x + box.width / 2, box.y + 40];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 12, y + 6, { steps: 4 });
      await page.mouse.move(x, y, { steps: 4 });
      await page.mouse.up();
      await showView(page, 'Graph');
      await expect(page.locator('[data-tour="dagboard-graph"]')).toBeVisible();
      await showView(page, 'Split');
      await showView(page, 'Dagboard');
      await edit.click();
      await expect(edit).toHaveAttribute('aria-pressed', 'false');
      // From the split, Edit opens the graph's editor
      await showView(page, 'Split');
      await edit.click();
      await expect(graph).toHaveAttribute('aria-pressed', 'true');
      await edit.click();
      await showView(page, 'Dagboard');
      await expect(unsaved, sample.file).toHaveCount(0);
      await goHome(page);
    }
  });
}

sampleTest("in edit mode, a widget's changed label shows unsaved changes, and leaving asks, until it's put back", { tag: '@daily' }, async ({ page }) => {
  const edit = page.locator('[data-tour="dagboard-toolbar-edit"]');
  const unsaved = page.getByRole('group', { name: 'Unsaved changes' });
  const leaving = page.getByRole('dialog', { name: 'Unsaved changes' });
  const chart = page.locator('[data-tour^="viz-widget-"]').first();
  // A real change shows them, and leaving asks. Edit stays on, since leaving it with a change
  // would compute the dagboard
  const editor = page.getByRole('dialog').filter({ has: page.locator('[data-tour="node-editor-save-button"]') });
  const relabel = async (label?: string) => {
    // The chart's pencil
    await chart.locator('[data-tour="widget-edit"]').click();
    const field = editor.getByPlaceholder('Label');
    const saved = await field.inputValue();
    await field.fill(label ?? `${saved} (changed)`);
    await editor.locator('[data-tour="node-editor-save-button"]').click();
    await expect(editor).toHaveCount(0);
    return saved;
  };
  await openSample(page, PRICES);
  await page.locator('[data-tip-set="dagboard-view"]').getByRole('button', { name: "Don't show tips" }).click();
  await edit.click();
  const label = await relabel();
  await expect(unsaved).toBeVisible();
  await page.locator('[data-tour="dagboard-toolbar-home"]').click();
  await expect(leaving).toBeVisible();
  await leaving.getByRole('button', { name: 'Cancel' }).click();
  await expect(leaving).toHaveCount(0);

  // and putting it back takes them away
  await relabel(label);
  await expect(unsaved).toHaveCount(0);
  await edit.click();
  await goHome(page);
});

test("edit mode has one + in each view, at the dagboard's corner, alone or in the split, and at the expanded graph's above its minimap once it shows, where an Input Brick's node lands in the middle of the graph", async ({ page }) => {
  await openSample(page, PRICES);
  await page.locator('[data-tip-set="dagboard-view"]').getByRole('button', { name: "Don't show tips" }).click();
  await page.locator('[data-tour="dagboard-toolbar-edit"]').click();
  const plus = page.locator('[data-tour="dagboard-add-floating"]');
  const dagboard = page.locator('[data-tour="dagboard-pane"]');
  const graph = page.locator('[data-tour="dagboard-graph-pane"] [data-tour="dagboard-graph"]');
  // The graph's own view: its pane, as big as the view
  const flow = graph.locator('[data-tour="graph-view-pane"]');
  const box = async (locator: Locator) => (await locator.boundingBox())!;
  // The + in `where`'s bottom right corner, at most `up` px above it
  const atCorner = async (where: Locator, up: number) => {
    await expect(plus).toHaveCount(1);
    await expect(plus).toBeVisible();
    const [p, w] = [await box(plus), await box(where)];
    expect(w.x + w.width - (p.x + p.width)).toBeGreaterThan(0);
    expect(w.x + w.width - (p.x + p.width)).toBeLessThan(40);
    expect(w.y + w.height - (p.y + p.height)).toBeGreaterThan(0);
    expect(w.y + w.height - (p.y + p.height)).toBeLessThan(up);
  };

  await atCorner(dagboard, 40);
  await showView(page, 'Split');
  await atCorner(dagboard, 40);
  await expect(graph.locator('[data-position="top-right"] [aria-haspopup="menu"]')).toHaveCount(0);

  // Expanded, on the graph, clear of its zoom bar, and above its minimap once the bar shows it, with
  // no ƒx tab over it
  await showView(page, 'Graph');
  await expect(page.locator('[data-tour="dagboard-bricks-tab"]')).toHaveCount(0);
  await expect(plus.locator('xpath=ancestor::*[@data-tour="dagboard-graph"]')).toHaveCount(1);
  await atCorner(flow, 40);
  await graph.getByRole('button', { name: 'Show the minimap' }).click();
  await atCorner(flow, 200);
  const [p, minimap, controls] = [await box(plus), await box(graph.locator('[data-tour="graph-view-minimap"]')), await box(graph.locator('[data-tour="graph-view-controls"]'))];
  expect(p.y + p.height).toBeLessThanOrEqual(minimap.y);
  expect(p.x).toBeGreaterThan(controls.x + controls.width);

  // An Input Brick from it: its node's corner in the middle of the graph in view
  const ids = await graph.locator('[data-box-place]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-box-place')));
  await plus.click();
  await page.locator('[data-tour="dagboard-add-input"]').click();
  await page.locator('[data-tour="input-widget-card-text-input"]').click();
  const editor = page.getByRole('dialog').filter({ has: page.locator('[data-tour="node-editor-save-button"]') });
  await editor.getByPlaceholder('Label').fill('Where');
  await editor.locator('[data-tour="node-editor-save-button"]').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const node = graph.locator(`[data-box-place]:not(${ids.map((id) => `[data-box-place="${id}"]`).join(', ')})`);
  await expect(node).toHaveCount(1);
  const [n, g] = [await box(node), await box(flow)];
  expect(Math.abs(n.x - (g.x + g.width / 2))).toBeLessThan(2);
  expect(Math.abs(n.y - (g.y + g.height / 2))).toBeLessThan(2);

  // and back to the split, where it's the dagboard's again
  await showView(page, 'Split');
  await atCorner(dagboard, 40);
});

test("edit mode's one + adds a Viz Brick in a new panel at the end of the tab, or in the panel clicked last, and none of the panels has a + of its own", async ({ page }) => {
  await openSample(page, PRICES);
  await page.locator('[data-tip-set="dagboard-view"]').getByRole('button', { name: "Don't show tips" }).click();
  await page.locator('[data-tour="dagboard-toolbar-edit"]').click();
  const plus = page.locator('[data-tour="dagboard-add-floating"]');
  const panels = page.locator('.mantine-Card-root[data-tour^="output-panel-"]');
  const charts = (panel: Locator) => panel.locator('[data-tour^="viz-widget-"]');
  const editor = page.getByRole('dialog').filter({ has: page.locator('[data-tour="node-editor-save-button"]') });
  const chart = async (item: 'dagboard-add-viz' | 'dagboard-add-viz-new-panel', label: string) => {
    await plus.click();
    await page.locator(`[data-tour="${item}"]`).click();
    await page.locator('[data-tour="input-widget-card-text-output"]').click();
    await editor.getByPlaceholder('Label').fill(label);
    await editor.locator('[data-tour="node-editor-save-button"]').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  await expect(page.getByRole('button', { name: ADD })).toHaveCount(1);
  const count = await panels.count();
  const first = await charts(panels.first()).count();

  // A new panel at the end of the tab, with the chart, and still one +
  await chart('dagboard-add-viz-new-panel', 'In a new panel');
  await expect(panels).toHaveCount(count + 1);
  await expect(charts(panels.last())).toHaveCount(1);
  await expect(charts(panels.last())).toContainText('In a new panel');
  await expect(page.getByRole('button', { name: ADD })).toHaveCount(1);

  // The panel clicked last gets the next chart: the first, then the new one
  await panels.first().click({ position: { x: 4, y: 2 } });
  await chart('dagboard-add-viz', 'In the first panel');
  await expect(charts(panels.first())).toHaveCount(first + 1);
  await panels.last().click({ position: { x: 4, y: 2 } });
  await chart('dagboard-add-viz', 'In the new panel');
  await expect(charts(panels.last())).toHaveCount(2);
  await expect(panels).toHaveCount(count + 1);
});

test("edit mode's graph draws its boxes as view mode's full view does, a Logic Brick's icon in its kind's colour, with each run state, under the same legend", async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openSample(page, PRICES);
  await page.locator('[data-tip-set="dagboard-view"]').getByRole('button', { name: "Don't show tips" }).click();
  await page.locator('[data-tour="dagboard-toolbar-edit"]').click();
  await showView(page, 'Graph');
  const graph = page.locator('[data-tour="dagboard-graph-pane"] [data-tour="dagboard-graph"]');
  const brick = graph.locator('[data-tour="graph-node"][data-kind="function"]').first();
  // The brick's icon in its kind's colour, Mantine's green 8 in light, as Make's and view mode's are
  await expect(brick.locator('svg path[d^="M2.5 9.5A4 4 0 0 1 6.5 5.5"]')).toHaveCSS('stroke', 'rgb(47, 158, 68)');
  await expect(brick.getByRole('button', { name: 'Edit node' })).toBeVisible();
  await expect(brick.locator('[data-tour="graph-node-slots"]')).toBeVisible();
  await expect(graph.locator('[data-tour="graph-node"][data-run-state="done"]')).toHaveCount(11);
  await expect(graph.getByRole('list', { name: 'Legend' }).getByRole('listitem')).toHaveText(['done', 'running', 'queued', 'failed', 'input']);
  await expect(graph).toContainText('Graph · editing. Drag from an output to an input to connect them.');
});

test("the grid lays each widget out on its columns, and in edit mode a widget resizes and drags by whole columns, which shows unsaved changes", async ({ page }) => {
  await openSample(page, PRICES);
  await page.locator('[data-tip-set="dagboard-view"]').getByRole('button', { name: "Don't show tips" }).click();
  const grid = page.locator('.grid-stack').first();
  const items = grid.locator(':scope > .grid-stack-item');
  // Where the grid places a widget, in its columns, and where it draws it, in pixels
  const placed = async (item = items.first()) => {
    const [g, box, columns] = [(await grid.boundingBox())!, (await item.boundingBox())!, await grid.evaluate((el) => Number(getComputedStyle(el).getPropertyValue('--gs-columns')))];
    const attr = async (name: string, fallback: number) => Number((await item.getAttribute(name)) ?? fallback);
    const column = g.width / columns;
    return { x: await attr('gs-x', 0), w: await attr('gs-w', 1), column, left: (box.x - g.x) / column, width: box.width / column };
  };
  await expect(items.first()).toBeVisible();
  for (const item of await items.all()) {
    const { x, w, left, width } = await placed(item);
    expect(left).toBeCloseTo(x, 1);
    expect(width).toBeCloseTo(w, 1);
  }

  const edit = page.locator('[data-tour="dagboard-toolbar-edit"]');
  await edit.click();
  await expect(edit).toHaveAttribute('aria-pressed', 'true');
  const unsaved = page.getByRole('group', { name: 'Unsaved changes' });
  await expect(unsaved).toHaveCount(0);
  // A widget at least two columns wide, one column narrower from its corner's handle
  const wide = items.filter({ has: page.locator('[data-tour^="viz-widget-"]') }).and(page.locator('[gs-w]')).first();
  await wide.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const before = await placed(wide);
  expect(before.w).toBeGreaterThan(1);
  await wide.hover();
  const handle = (await wide.locator(':scope > .ui-resizable-se').boundingBox())!;
  const [hx, hy] = [handle.x + handle.width / 2, handle.y + handle.height / 2];
  await page.mouse.move(hx, hy);
  await page.mouse.down();
  await page.mouse.move(hx - before.column, hy, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await placed(wide)).w).toBe(before.w - 1);
  await expect(unsaved).toBeVisible();

  // and dragged by its title one column right, into the room that left, with its title below the
  // toolbar, wherever the resize scrolled the page to
  await wide.evaluate((element) => {
    let scroller = element.parentElement;
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) {
      scroller = scroller.parentElement;
    }
    (scroller ?? document.scrollingElement!).scrollBy(0, element.getBoundingClientRect().top - 120);
  });
  const box = (await wide.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + 40];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + before.column / 2, y, { steps: 4 });
  await page.mouse.move(x + before.column, y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await placed(wide)).x).toBe(before.x + 1);
  const after = await placed(wide);
  expect(after.left).toBeCloseTo(before.x + 1, 1);
  expect(after.width).toBeCloseTo(before.w - 1, 1);
});

test("in edit mode a chart's drop preview follows the pointer one cell at a time, beside and into widgets of other sizes, and the chart drops there", async ({ page }) => {
  await openSample(page, 'premier-league-2023-24');
  await page.locator('[data-tip-set="dagboard-view"]').getByRole('button', { name: "Don't show tips" }).click();
  const edit = page.locator('[data-tour="dagboard-toolbar-edit"]');
  await edit.click();
  await expect(edit).toHaveAttribute('aria-pressed', 'true');
  const grid = page.locator('.grid-stack').first();
  const items = grid.locator(':scope > .grid-stack-item');
  await expect(items.first()).toBeVisible();
  const place = async (item: Locator) => {
    const attr = async (name: string, fallback: number) => Number((await item.getAttribute(name)) ?? fallback);
    return { x: await attr('gs-x', 0), y: await attr('gs-y', 0), w: await attr('gs-w', 1), h: await attr('gs-h', 1) };
  };
  // The bottom row's first chart, beside one of another size, below the row of two charts, each
  // found by its id, since the grid reorders them
  const ids = await items.evaluateAll((elements) => elements.map((element) => element.getAttribute('gs-id')!));
  const places = await Promise.all(ids.map(async (id) => { const item = grid.locator(`:scope > [gs-id="${id}"]`); return { item, ...(await place(item)) }; }));
  const bottom = Math.max(...places.map(({ y }) => y));
  const chart = places.find(({ x, y }) => x === 0 && y === bottom)!;
  const beside = places.find(({ x, y }) => x === chart.w && y === bottom)!;
  expect([beside.w, beside.h]).not.toEqual([chart.w, chart.h]);
  expect(places.some(({ y, h }) => y + h === bottom)).toBe(true);
  const [g, columns] = [(await grid.boundingBox())!, await grid.evaluate((el) => Number(getComputedStyle(el).getPropertyValue('--gs-columns')))];
  const [column, row] = [g.width / columns, 94];

  // Dragged by its title, from the page's middle, where the grid doesn't scroll the page, a cell
  // at a time: the preview there as the pointer gets there, and the chart there once dropped
  const preview = grid.locator(':scope > .grid-stack-placeholder');
  const dragBy = async (dx: number, dy: number) => {
    await chart.item.evaluate((element) => {
      let scroller = element.parentElement;
      while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) {
        scroller = scroller.parentElement;
      }
      (scroller ?? document.scrollingElement!).scrollBy(0, element.getBoundingClientRect().top - 300);
    });
    const before = await place(chart.item);
    const box = (await chart.item.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + 40];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + (dx * column) / 2, y + (dy * row) / 2, { steps: 4 });
    await page.mouse.move(x + dx * column, y + dy * row, { steps: 4 });
    await expect(preview).toHaveAttribute('gs-x', `${before.x + dx}`);
    await expect(preview).toHaveAttribute('gs-y', `${before.y + dy}`);
    await page.mouse.up();
    await expect(preview).toHaveCount(0);
    await expect.poll(async () => { const { x, y } = await place(chart.item); return [x, y]; }).toEqual([before.x + dx, before.y + dy]);
  };
  // up into the two charts above, right into the one beside, then left, and down
  await dragBy(0, -1);
  await dragBy(1, 0);
  await dragBy(-1, 0);
  await dragBy(0, 1);
});

test("in edit mode a widget dragged or resized near the dagboard's bottom edge scrolls it down, and near its top edge back up", async ({ page }) => {
  await openSample(page, 'log-monitoring');
  await page.locator('[data-tip-set="dagboard-view"]').getByRole('button', { name: "Don't show tips" }).click();
  const edit = page.locator('[data-tour="dagboard-toolbar-edit"]');
  await edit.click();
  await expect(edit).toHaveAttribute('aria-pressed', 'true');
  await showView(page, 'Dagboard');
  const grid = page.locator('.grid-stack').first();
  const items = grid.locator(':scope > .grid-stack-item');
  await expect(items.first()).toBeVisible();
  // The dagboard's scroller: its scroll, and its box on screen
  const scroller = async () => grid.evaluate((element) => {
    let scroller = element.parentElement;
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) {
      scroller = scroller.parentElement;
    }
    const box = scroller!.getBoundingClientRect();
    return { top: scroller!.scrollTop, end: scroller!.scrollHeight - scroller!.clientHeight, boxTop: Math.max(box.top, 0), boxBottom: Math.min(box.bottom, window.innerHeight) };
  });
  const start = await scroller();
  expect(start.top).toBe(0);
  expect(start.end).toBeGreaterThan(200);

  // The widget at the grid's top, dragged by its title and held near the bottom edge
  const first = items.filter({ has: page.locator('[data-tour^="viz-widget-"]') }).first();
  const box = (await first.boundingBox())!;
  const x = box.x + box.width / 2;
  await page.mouse.move(x, box.y + 24);
  await page.mouse.down();
  await page.mouse.move(x, box.y + 40, { steps: 4 });
  await page.mouse.move(x, start.boxBottom - 10, { steps: 8 });
  await expect.poll(async () => (await scroller()).top).toBeGreaterThan(200);
  // and near the top edge, back up
  await page.mouse.move(x, start.boxTop + 10, { steps: 8 });
  await expect.poll(async () => (await scroller()).top).toBe(0);
  await page.mouse.up();
  await expect(page.locator('.grid-stack-placeholder')).toHaveCount(0);

  // A widget's corner, held near the bottom edge, grows it as the dagboard scrolls
  const last = items.last();
  const rows = Number((await last.getAttribute('gs-h')) ?? 1);
  await last.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  // With its corner below the Bricks tab at the page's edge, which stays over the dagboard
  const tab = (await page.locator('[data-tour="dagboard-bricks-tab"]').boundingBox())!;
  const corner = last.locator(':scope > .ui-resizable-se');
  // It shows on hover
  await last.hover();
  const below = tab.y + tab.height + 24 - (await corner.boundingBox())!.y;
  if (below > 0) {
    await last.evaluate((element, by) => {
      let scroller = element.parentElement;
      while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) {
        scroller = scroller.parentElement;
      }
      scroller!.scrollTop -= by;
    }, below);
  }
  await last.hover();
  const handle = (await corner.boundingBox())!;
  const before = (await scroller()).top;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2, start.boxBottom - 6, { steps: 8 });
  await expect.poll(async () => (await scroller()).top).toBeGreaterThan(before + 100);
  await page.mouse.up();
  await expect.poll(async () => Number((await last.getAttribute('gs-h')) ?? 1)).toBeGreaterThan(rows + 1);
});

test("in edit mode a chart dragged onto the card below the panels moves into a new panel, and back into the first, where the preview shows it", async ({ page }) => {
  // Tall enough for the panel's last chart and the card below it
  await page.setViewportSize({ width: 1280, height: 1200 });
  await openSample(page, 'log-monitoring');
  await page.locator('[data-tip-set="dagboard-view"]').getByRole('button', { name: "Don't show tips" }).click();
  const edit = page.locator('[data-tour="dagboard-toolbar-edit"]');
  await edit.click();
  await expect(edit).toHaveAttribute('aria-pressed', 'true');
  await showView(page, 'Dagboard');
  const panels = page.locator('[data-tour^="output-panel-"][id^="panel-"]');
  await expect(panels).toHaveCount(1);
  const first = panels.first().locator('.grid-stack');
  const card = page.locator('[data-tour="new-output-panel"] .grid-stack');
  // The panel's last widget, found by its id, since the grid reorders them
  const ids = await first.locator(':scope > .grid-stack-item').evaluateAll((elements) => elements.map((element) => [element.getAttribute('gs-id')!, Number(element.getAttribute('gs-y') ?? 0)] as const));
  const id = ids.reduce((last, next) => (next[1] > last[1] ? next : last))[0];
  const chart = page.locator(`.grid-stack-item[gs-id="${id}"]`);
  await card.evaluate((element) => {
    let scroller = element.parentElement;
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) {
      scroller = scroller.parentElement;
    }
    (scroller ?? document.scrollingElement!).scrollBy(0, element.getBoundingClientRect().bottom - window.innerHeight + 40);
  });
  const preview = page.locator('.grid-stack-placeholder');
  // Onto a grid's first cell, or its bottom row. The grid a widget goes into is the one most of the
  // widget is over, not the one under the pointer, so the widget, held near its top, is brought over
  // the grid: its middle on the card, or its bottom just inside the panel's.
  const dragOnto = async (target: Locator, bottom = false) => {
    const [from, to] = [(await chart.boundingBox())!, (await target.boundingBox())!];
    const [x, y] = [from.x + from.width / 2, from.y + 24];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 20, { steps: 4 });
    // where the widget's top lands, the pointer being 24 px below it
    const top = bottom ? to.y + to.height - 10 - from.height : to.y + to.height / 2 - from.height / 2;
    await page.mouse.move(to.x + 10 + Math.min(from.width, to.width) / 2, top + 24, { steps: 16 });
    await expect(preview).toHaveCount(1);
    await expect(target.locator(':scope > .grid-stack-placeholder')).toHaveCount(1);
    await page.mouse.up();
    await expect(preview).toHaveCount(0);
  };

  await dragOnto(card);
  await expect(panels).toHaveCount(2);
  const second = panels.nth(1).locator('.grid-stack');
  await expect(second.locator(`:scope > .grid-stack-item[gs-id="${id}"]`)).toHaveCount(1);
  await expect(first.locator(`:scope > .grid-stack-item[gs-id="${id}"]`)).toHaveCount(0);
  // the widget itself, not the copy it dragged as
  await expect(second.locator(`:scope > .grid-stack-item[gs-id="${id}"] [data-tour^="viz-widget-"]`)).toHaveCount(1);
  await expect(page.locator('.grid-stack-drag-helper')).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Unsaved changes' })).toBeVisible();

  // and back into the first panel, at its bottom
  await dragOnto(first, true);
  await expect(first.locator(`:scope > .grid-stack-item[gs-id="${id}"]`)).toHaveCount(1);
  await expect(second.locator(':scope > .grid-stack-item')).toHaveCount(0);
});

test("in edit mode a widget picked up drags as it was, a chart with its plot and axes and a scrolled table with its rows, at its size", async ({ page }) => {
  await openSample(page, 'log-monitoring');
  await page.locator('[data-tip-set="dagboard-view"]').getByRole('button', { name: "Don't show tips" }).click();
  const edit = page.locator('[data-tour="dagboard-toolbar-edit"]');
  await edit.click();
  await expect(edit).toHaveAttribute('aria-pressed', 'true');
  const items = page.locator('.grid-stack').first().locator(':scope > .grid-stack-item');
  const chart = items.filter({ has: page.locator('[data-tour^="viz-widget-Line Chart"]') }).first();
  const table = items.filter({ has: page.locator('[data-tour^="viz-widget-Table"]') }).first();
  await expect(chart.locator('canvas').first()).toBeVisible();
  await expect(table.locator('tbody tr').first()).toBeVisible();

  // What a widget's content shows: its size, its canvases' pixels and its scrollers' scroll
  const looks = (content: Element) => ({
    width: content.getBoundingClientRect().width,
    height: content.getBoundingClientRect().height,
    canvases: [...content.querySelectorAll('canvas')].map((canvas) => canvas.toDataURL()),
    scrolls: [...content.querySelectorAll('*')].filter((e) => e.scrollTop || e.scrollLeft).map((e) => [e.scrollTop, e.scrollLeft]),
  });
  const helper = page.locator('body > .grid-stack-drag-helper > .grid-stack-item-content');
  const drag = async (item: Locator) => {
    // from the page's middle, where the split's graph doesn't cover it
    await item.evaluate((element) => {
      let scroller = element.parentElement;
      while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) {
        scroller = scroller.parentElement;
      }
      (scroller ?? document.scrollingElement!).scrollBy(0, element.getBoundingClientRect().top - 300);
    });
    const before = await item.locator(':scope > .grid-stack-item-content').evaluate(looks);
    const box = (await item.boundingBox())!;
    const [x, y] = [box.x + 80, box.y + 24];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 10, y + 5, { steps: 3 });
    await page.mouse.move(x + 20, y + 10, { steps: 3 });
    await expect(helper).toHaveCount(1);
    const during = await helper.evaluate(looks);
    await page.mouse.move(x, y, { steps: 3 });
    await page.mouse.up();
    await expect(helper).toHaveCount(0);
    return { before, during };
  };

  // The chart's plot and axes are in its canvas, which a copy of its DOM leaves blank
  const plotted = await drag(chart);
  expect(plotted.before.canvases.length).toBeGreaterThan(0);
  const blank = await page.evaluate(([width, height]) => Object.assign(document.createElement('canvas'), { width, height }).toDataURL(), await chart.locator('canvas').first().evaluate((c: HTMLCanvasElement) => [c.width, c.height]));
  expect(plotted.before.canvases[0]).not.toBe(blank);
  expect(plotted.during).toEqual(plotted.before);

  // The table, scrolled down, draws only the rows in view, from where it's scrolled
  await table.locator('tbody').evaluate((body) => {
    let scroller = body.parentElement;
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) {
      scroller = scroller.parentElement;
    }
    scroller!.scrollTop = 150;
  });
  const scrolled = await drag(table);
  expect(scrolled.before.scrolls.length).toBeGreaterThan(0);
  expect(scrolled.during).toEqual(scrolled.before);
});

test("in edit mode a widget shows it can move on hover and keyboard focus, the grid's dots turn blue while it drags, and it glides into its cell, with no motion when reduced", async ({ page }) => {
  await openSample(page, 'log-monitoring');
  await page.locator('[data-tip-set="dagboard-view"]').getByRole('button', { name: "Don't show tips" }).click();
  const edit = page.locator('[data-tour="dagboard-toolbar-edit"]');
  await edit.click();
  await expect(edit).toHaveAttribute('aria-pressed', 'true');
  const grid = page.locator('.grid-stack').first();
  const item = grid.locator(':scope > .grid-stack-item').filter({ has: page.locator('[data-tour^="viz-widget-Line Chart"]') }).first();
  const card = item.locator('[data-tour^="viz-widget-"]');
  const input = page.locator('[data-tour^="input-widget-wrapper-"]').first();
  await item.evaluate((element) => {
    let scroller = element.parentElement;
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) {
      scroller = scroller.parentElement;
    }
    (scroller ?? document.scrollingElement!).scrollBy(0, element.getBoundingClientRect().top - 300);
  });
  const style = (locator: Locator, property: string) => locator.evaluate((element, property) => getComputedStyle(element).getPropertyValue(property), property);
  const actions = (locator: Locator) => style(locator.locator('.node-actions').first(), 'opacity');

  // At rest: no ring or lift, the pencil and ⋯ dimmed
  await page.mouse.move(0, 0);
  await expect.poll(() => style(card, 'box-shadow')).not.toContain('0px 0px 0px 1px');
  await expect.poll(() => actions(card)).toBe('0.55');
  await expect.poll(() => style(input, 'outline-color')).toBe('rgba(0, 0, 0, 0)');
  // Hovered: a ring and a lift, and the pencil and ⋯ in full
  await card.hover({ position: { x: 200, y: 100 } });
  await expect.poll(() => style(card, 'box-shadow')).toContain('0px 0px 0px 1px');
  await expect.poll(() => actions(card)).toBe('1');
  await input.hover();
  await expect.poll(() => style(input, 'outline-color')).not.toBe('rgba(0, 0, 0, 0)');
  await expect.poll(() => actions(input)).toBe('1');
  // Focused from the keyboard, with the pointer away: the same
  await page.mouse.move(0, 0);
  await card.getByRole('button', { name: /^Edit / }).focus();
  await expect.poll(() => style(card, 'box-shadow')).toContain('0px 0px 0px 1px');
  await expect.poll(() => actions(card)).toBe('1');

  // The dots, at the gaps' crossings, turn blue while the chart drags, and back once it's dropped
  const dots = page.locator('.grid-dots').first();
  const dotColor = () => style(dots, '--grid-dot-color');
  const resting = await dotColor();
  const box = (await item.boundingBox())!;
  const [x, y] = [box.x + 80, box.y + 24];
  const drag = async () => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 40, y + 47, { steps: 4 });
    await page.mouse.move(x + 80, y + 94, { steps: 4 });
  };
  await drag();
  await expect.poll(dotColor).not.toBe(resting);
  await expect.poll(dotColor).toContain('color-mix');
  await page.mouse.up();
  await expect.poll(dotColor).toBe(resting);
  // It glides from where it was let go into its cell
  const content = item.locator(':scope > .grid-stack-item-content');
  const glides = () => content.evaluate((element) => element.getAnimations().length);
  await expect.poll(glides, { intervals: [10] }).toBeGreaterThan(0);
  await expect.poll(glides).toBe(0);

  // With reduced motion, it's dropped where it lands at once
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Its box comes from the same call that scrolls it into view: WebKit's boundingBox() can find
  // no box for it here, just after the drop and the media change, though it's in view
  const again = await item.evaluate((element) => {
    element.scrollIntoView({ block: 'center' });
    const { x, y } = element.getBoundingClientRect();
    return { x, y };
  });
  await page.mouse.move(again.x + 80, again.y + 24);
  await page.mouse.down();
  await page.mouse.move(again.x + 120, again.y - 23, { steps: 4 });
  await page.mouse.move(again.x + 160, again.y - 70, { steps: 4 });
  await page.mouse.up();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await glides()).toBe(0);
  expect(await style(card, 'transition-duration')).toBe('0s');
});

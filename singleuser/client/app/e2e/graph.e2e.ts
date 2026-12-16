// A dagboard's graph on the release, each in its own browser and a new, empty context:
// its graph split above it, compact, and its full view in Chromium, the split's three
// views, its linked selection and its size through a reload, the first run's Graph, no graph on a phone,
// nothing of a view that's off drawn or reached, and the compact graph's colours
// by kind and their legend. The fixtures check that no request leaves the origin.
import type { Locator, Page } from '@playwright/test';
import { computed, expect, GRAPH_SHOWN_KEY, openSample, test } from './fixtures.ts';
import { PRICES, showView } from './helpers.ts';

test("in Chromium, a dagboard's Graph splits the page, its graph compact above the widgets, and Full screen shows only the dagboard, with the bricks' slots and no box over another, until Escape", async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', "The issue asks for the toggle in Chromium's full screen");
  await openSample(page, PRICES);
  await page.locator('[data-tip-set="dagboard-view"]').getByRole('button', { name: 'Got it' }).click();
  const fullScreen = () => page.evaluate(() => document.fullscreenElement === document.documentElement);
  const toggle = page.locator('[data-tour="dagboard-toolbar-full-screen"]');
  // The sidebar's rail, which a dagboard's page opens with
  const rail = page.getByTestId('sidebar-rail');
  const charts = page.getByRole('button', { name: 'Show SIM' });
  // The page's Escape, with the pointer off the button, since Escape closes its tooltip first
  const escape = async () => {
    await page.mouse.move(1, 1);
    await page.keyboard.press('Escape');
  };

  // With Graph off, the dagboard and its toolbar alone in the browser's full screen, without the
  // rail and with the button's tooltip closed, which Escape ends
  await toggle.hover();
  await expect(page.getByRole('tooltip', { name: 'Full screen' })).toBeVisible();
  await toggle.click();
  await expect.poll(fullScreen).toBe(true);
  await expect(toggle).toHaveAttribute('aria-label', 'Exit full screen');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await expect(rail).not.toBeInViewport();
  await expect(charts).toHaveCount(3);
  await escape();
  await expect.poll(fullScreen).toBe(false);
  await expect(toggle).toHaveAttribute('aria-label', 'Full screen');
  await expect(rail).toBeInViewport();

  // Split: the graph above the widgets, which its divider resizes
  await showView(page, 'Split');
  const band = page.locator('[data-tour="dagboard-graph-pane"]');
  const divider = page.getByRole('separator', { name: 'Resize the graph' });
  await expect(divider).toHaveAttribute('aria-valuenow', '50');
  await expect(charts).toHaveCount(3);
  const bandBox = (await band.boundingBox())!;
  const chart = (await page.locator('[data-tour^="viz-widget-"]').first().boundingBox())!;
  expect(chart.y).toBeGreaterThanOrEqual(bandBox.y + bandBox.height);
  await dragDivider(page, 60);
  const size = (await divider.getAttribute('aria-valuenow'))!;
  expect(Number(size)).toBeGreaterThan(50);

  // Its 11 bricks have 12 edges between 11 pairs: brick 2 gives brick 3 both its dates. Brick 3, the
  // prices, has 4 inputs.
  const graph = band.locator('[data-tour="dagboard-graph"]');
  const boxes = graph.locator('[data-box-place]');
  const wires = graph.locator('[data-wire-id]');
  const slotRows = graph.locator('[data-tour="graph-node-slots"]');
  const inputsOf3 = graph.locator('[data-box-place="3"] [data-handle-type="target"]');
  const minimap = graph.locator('[data-tour="graph-view-minimap"]');
  // Each view fits the graph anew, with no box over another and every box inside its pane
  const laidOut = async () => {
    const pane = (await graph.boundingBox())!;
    const placed = await boxes.evaluateAll((nodes) =>
      nodes.map((node) => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return { x, y, width, height };
      }),
    );
    const overlapping = placed.flatMap((a, i) =>
      placed.slice(i + 1).filter((b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height),
    );
    const outside = placed.filter((b) => b.x < pane.x || b.y < pane.y || b.x + b.width > pane.x + pane.width || b.y + b.height > pane.y + pane.height);
    return { overlapping: overlapping.length, outside: outside.length };
  };
  const compact = async () => {
    await expect(toggle).toHaveAttribute('aria-label', 'Full screen');
    await expect(rail).toBeInViewport();
    await expect(boxes).toHaveCount(11);
    await expect(slotRows).toHaveCount(0);
    await expect(inputsOf3).toHaveCount(1);
    await expect(wires).toHaveCount(11);
    await expect(minimap).toHaveCount(0);
    await expect.poll(laidOut).toEqual({ overlapping: 0, outside: 0 });
  };
  const slots = async () => {
    await expect(toggle).toHaveAttribute('aria-label', 'Exit full screen');
    await expect(rail).not.toBeInViewport();
    await expect(slotRows.first()).toBeVisible();
    await expect(inputsOf3).toHaveCount(4);
    await expect(wires).toHaveCount(12);
    await expect(minimap).toHaveCount(0);
    await expect(charts).toHaveCount(3);
    await expect.poll(laidOut).toEqual({ overlapping: 0, outside: 0 });
  };
  await compact();
  await expect(graph.getByRole('list', { name: 'Legend' })).toBeVisible();
  await expect(graph.locator('[data-tour="graph-node"][data-run-state="done"]')).toHaveCount(11);

  // The minimap, offered only in the expanded graph, where it's hidden until the zoom bar shows it,
  // which Escape returns to the split
  const showMinimap = graph.getByRole('button', { name: 'Show the minimap' });
  await expect(graph.locator('[data-tour="dagboard-graph-minimap"]')).toHaveCount(0);
  await expect(showMinimap).toHaveCount(0);
  await showView(page, 'Graph');
  await expect(minimap).toHaveCount(0);
  await showMinimap.click();
  await expect(minimap).toBeVisible();
  await escape();
  await expect(page.locator('[data-tour="dagboard-split"]')).toHaveAttribute('data-view', 'split');
  await expect(minimap).toHaveCount(0);

  // It pans, from a corner the fitted graph leaves empty, and zooms out
  const viewport = graph.locator('[data-tour="graph-view-pane"] > div');
  const transform = () => viewport.evaluate((element) => (element as HTMLElement).style.transform);
  const pane = (await graph.locator('[data-tour="graph-view-pane"]').boundingBox())!;
  const panned = await transform();
  await page.mouse.move(pane.x + 8, pane.y + 8);
  await page.mouse.down();
  await page.mouse.move(pane.x + 88, pane.y + 48, { steps: 5 });
  await page.mouse.up();
  await expect.poll(transform).not.toBe(panned);
  const zoomed = await transform();
  await page.mouse.wheel(0, 200);
  await expect.poll(transform).not.toBe(zoomed);

  // Full screen: the slots, until Escape, Exit full screen or the browser's own exit, since a
  // test's Escape reaches the page only
  await toggle.click();
  await expect.poll(fullScreen).toBe(true);
  await slots();
  await escape();
  await expect.poll(fullScreen).toBe(false);
  await compact();
  // The split keeps the size it was given
  await expect(divider).toHaveAttribute('aria-valuenow', size);

  await toggle.click();
  await expect.poll(fullScreen).toBe(true);
  await slots();
  await toggle.click();
  await expect.poll(fullScreen).toBe(false);
  await compact();

  await toggle.click();
  await expect.poll(fullScreen).toBe(true);
  await page.evaluate(() => document.exitFullscreen());
  await compact();

  // Refused, as in a frame without the permission: the full view in the window, which Escape leaves too
  await page.evaluate(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new TypeError('Permissions check failed'));
  });
  await toggle.click();
  await slots();
  expect(await fullScreen()).toBe(false);
  await escape();
  await compact();

  // The dagboard alone: the graph goes out of sight, and the widgets stay
  await showView(page, 'Dagboard');
  await expect(band).toBeHidden();
  await expect(charts).toHaveCount(3);
});

test("a dagboard's Graph, a toggle, opens the split, where a chart selects its brick, whose divider keeps its size through a reload and closes or expands the graph dragged past its ends, and whose graph expands, with its minimap, until Escape, and reopens as it was closed", async ({ page, browserName }) => {
  // WebKit takes about a minute over each of its two computes, before and after the reload
  test.slow(browserName === 'webkit');
  await openSample(page, PRICES);
  await page.locator('[data-tip-set="dagboard-view"]').getByRole('button', { name: 'Got it' }).click();
  const pane = page.locator('[data-tour="dagboard-graph-pane"]');
  const graph = pane.locator('[data-tour="dagboard-graph"]');
  const charts = page.getByRole('button', { name: 'Show SIM' });
  const divider = page.getByRole('separator', { name: 'Resize the graph' });
  const height = async () => (await pane.boundingBox())!.height;
  const graphButton = page.locator('[data-tour="dagboard-toolbar-graph"]');
  const expand = page.locator('[data-tour="dagboard-graph-expand"]');
  const minimap = graph.locator('[data-tour="graph-view-minimap"]');

  // Split, from Graph with no menu: the graph above, the widgets below it, half each, which run in
  // both, and no minimap
  await graphButton.click();
  await expect(graphButton).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(graph.locator('[data-tour="graph-node"][data-run-state="done"]')).toHaveCount(11);
  await expect(charts).toHaveCount(3);
  await expect(divider).toHaveAttribute('aria-valuenow', '50');
  await expect(minimap).toHaveCount(0);
  const paneBox = (await pane.boundingBox())!;
  const chart = page.locator('[data-tour^="viz-widget-"]').first();
  expect((await chart.boundingBox())!.y).toBeGreaterThanOrEqual(paneBox.y + paneBox.height);

  // A chart selects its brick in the graph, and the graph's empty pane clears it
  const linkedNode = graph.locator('[data-tour="graph-node"][data-linked]');
  await chart.locator('h4').click();
  await expect(chart).toHaveAttribute('data-linked', 'true');
  await expect(linkedNode).toHaveCount(1);
  await expect(linkedNode).toBeInViewport();
  await linkedNode.click();
  await expect(chart).toHaveAttribute('data-linked', 'true');
  // which opens its run details beside the graph, closed before the divider moves
  const details = page.locator('[data-tour="dagboard-inspect-panel"] .mantine-Drawer-content');
  await expect(details).toBeVisible();
  await details.getByRole('button', { name: 'Close' }).click();
  await expect(details).toHaveCount(0);
  await graph.locator('[data-tour="graph-view-pane"]').click({ position: { x: 4, y: 4 } });
  await expect(linkedNode).toHaveCount(0);
  await expect(page.locator('[data-linked]')).toHaveCount(0);

  // The divider, 80 px down, and the same after a reload, where the page opens with Graph on, as
  // it was left
  await dragDivider(page, 80);
  const size = (await divider.getAttribute('aria-valuenow'))!;
  await expect.poll(async () => Math.abs((await height()) - paneBox.height - 80) <= 2).toBe(true);
  await page.reload();
  await page.locator('#snapshot-shown').waitFor({ state: 'attached' });
  await expect(graphButton).toHaveAttribute('aria-pressed', 'true');
  await expect(divider).toHaveAttribute('aria-valuenow', size);
  // Once the reload's compute is done, which WebKit takes a while over
  await computed(page);
  await expect.poll(async () => Math.abs((await height()) - paneBox.height - 80) <= 2).toBe(true);

  // A double-click puts it back in the middle
  await divider.dblclick();
  await expect(divider).toHaveAttribute('aria-valuenow', '50');

  // Expanded, the graph alone with its minimap, once its zoom bar shows it, and the widgets
  // out of sight, until Escape
  await expect(expand).toHaveAttribute('aria-pressed', 'false');
  await expand.click();
  await expect(graph).toBeVisible();
  await expect(divider).toHaveCount(0);
  await expect(charts).toHaveCount(0);
  await expect(minimap).toHaveCount(0);
  await graph.getByRole('button', { name: 'Show the minimap' }).click();
  await expect(minimap).toBeVisible();
  await expect(expand).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.move(1, 1);
  await page.keyboard.press('Escape');
  await expect(divider).toHaveAttribute('aria-valuenow', '50');
  await expect(charts).toHaveCount(3);
  await expect(minimap).toHaveCount(0);

  // Graph off, from the expanded graph: the dagboard alone, and Graph on opens the graph as it was
  // closed, expanded, with its minimap, after a reload too, until Escape gives back the split
  await expand.click();
  await expect(divider).toHaveCount(0);
  await graphButton.click();
  await expect(pane).toBeHidden();
  await expect(charts).toHaveCount(3);
  await graphButton.click();
  await expect(minimap).toBeVisible();
  await expect(divider).toHaveCount(0);
  await expect(charts).toHaveCount(0);
  await page.reload();
  await page.locator('#snapshot-shown').waitFor({ state: 'attached' });
  await expect(graphButton).toHaveAttribute('aria-pressed', 'true');
  await expect(minimap).toBeVisible();
  await expect(divider).toHaveCount(0);
  await page.mouse.move(1, 1);
  await page.keyboard.press('Escape');
  await expect(divider).toBeVisible();
  await expect(charts).toHaveCount(3);

  // The divider dragged to the top closes the graph, with a hint until it's released, and Graph on
  // opens the split as it was; dragged to the bottom, it expands the graph
  const split = page.locator('[data-tour="dagboard-split"]');
  const hint = page.locator('[data-tour="dagboard-split-hint"]');
  const drag = async (to: 'top' | 'bottom') => {
    const handle = (await divider.boundingBox())!;
    const area = (await split.boundingBox())!;
    const x = handle.x + handle.width / 2;
    await page.mouse.move(x, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, to === 'top' ? area.y + 4 : area.y + area.height - 4, { steps: 8 });
  };
  await drag('top');
  await expect(hint).toHaveText('Release to close the graph');
  await expect(divider).toHaveAttribute('aria-valuetext', 'Release to close the graph');
  await page.mouse.up();
  await expect(split).toHaveAttribute('data-view', 'dagboard');
  await expect(graphButton).toHaveAttribute('aria-pressed', 'false');
  await expect(hint).toHaveCount(0);
  await graphButton.click();
  await expect(divider).toHaveAttribute('aria-valuenow', '50');
  await drag('bottom');
  await expect(hint).toHaveText('Release to expand the graph');
  await page.mouse.up();
  await expect(split).toHaveAttribute('data-view', 'graph');
  await expect(expand).toHaveAttribute('aria-pressed', 'true');
  await expect(minimap).toBeVisible();
  await page.mouse.move(1, 1);
  await page.keyboard.press('Escape');
  await expect(divider).toHaveAttribute('aria-valuenow', '50');
  await expect(charts).toHaveCount(3);
});

test.describe('on the first run, with no Graph kept', () => {
  test.use({ graphShown: null });

  test("a dagboard opens with the graph split above it on a desktop, and then with the viewer's last Graph, in another dagboard and after a reload", async ({ page }) => {
    const graphButton = page.locator('[data-tour="dagboard-toolbar-graph"]');
    const split = page.locator('[data-tour="dagboard-split"]');
    const kept = () => page.evaluate((key) => localStorage.getItem(key), GRAPH_SHOWN_KEY);
    await openSample(page, PRICES);
    await expect(split).toHaveAttribute('data-view', 'split');
    await expect(graphButton).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('separator', { name: 'Resize the graph' })).toBeVisible();
    expect(await kept()).toBeNull();

    // off, in another dagboard and after a reload
    await page.locator('[data-tip-set]').getByRole('button', { name: "Don't show tips" }).click();
    await graphButton.click();
    await expect(split).toHaveAttribute('data-view', 'dagboard');
    expect(await kept()).toBe('false');
    await openSample(page, 'co2-at-mauna-loa');
    await expect(split).toHaveAttribute('data-view', 'dagboard');
    await page.reload();
    await page.locator('#snapshot-shown').waitFor({ state: 'attached' });
    await expect(split).toHaveAttribute('data-view', 'dagboard');

    // and on again
    await graphButton.click();
    await expect(split).toHaveAttribute('data-view', 'split');
    await openSample(page, PRICES);
    await expect(split).toHaveAttribute('data-view', 'split');
  });

  test('a dagboard opens with no graph and no Graph on a phone, where it is only read', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openSample(page, PRICES);
    await expect(page.locator('[data-tour="dagboard-split"]')).toHaveAttribute('data-view', 'dagboard');
    await expect(page.locator('[data-tour="dagboard-toolbar-graph"]')).toHaveCount(0);
  });
});

test.describe('with Graph kept on', () => {
  test.use({ graphShown: true });

  test('a dagboard on a phone shows no graph, though the viewer last left Graph on', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openSample(page, PRICES);
    await expect(page.locator('[data-tour="dagboard-split"]')).toHaveAttribute('data-view', 'dagboard');
    await expect(page.locator('[data-tour="dagboard-graph"]')).toHaveCount(0);
    await expect(page.locator('[data-tour="dagboard-toolbar-graph"]')).toHaveCount(0);
  });
});

test("a dagboard's compact graph colours each box by its kind, with its kind's icon, its name and module in its tooltip, and a legend of the colours that stays hidden once hidden", async ({ page }) => {
  await openSample(page, PRICES);
  await page.locator('[data-tip-set="dagboard-view"]').getByRole('button', { name: 'Got it' }).click();
  const graph = page.locator('[data-tour="dagboard-graph-pane"] [data-tour="dagboard-graph"]');
  const boxes = graph.locator('[data-tour="graph-node"]');
  const legend = graph.getByRole('list', { name: 'Box colors' });
  const toggle = graph.getByRole('button', { name: 'Box colors', exact: true });
  await showView(page, 'Split');
  await expect(boxes).toHaveCount(11);

  // One colour for each kind, which its swatch in the corner's legend has too
  const tints = await boxes.evaluateAll((all) =>
    all.map((box) => [(box as HTMLElement).dataset.kind!, getComputedStyle(box).backgroundImage] as const),
  );
  const byKind = new Map<string, Set<string>>();
  for (const [kind, tint] of tints) byKind.set(kind, (byKind.get(kind) ?? new Set()).add(tint));
  expect([...byKind.keys()].sort()).toEqual(['function', 'inputWidget', 'vizWidget']);
  expect([...byKind.values()].map((each) => each.size)).toEqual([1, 1, 1]);
  const tintOf = (kind: string) => [...byKind.get(kind)!][0]!;
  expect(new Set(['inputWidget', 'function', 'vizWidget'].map(tintOf)).size).toBe(3);
  await expect(legend.getByRole('listitem')).toHaveText(['input', 'Logic Brick', 'chart']);
  const swatches = await legend.locator('li > div').evaluateAll((all) => all.map((swatch) => getComputedStyle(swatch).backgroundImage));
  expect(swatches).toEqual(['inputWidget', 'function', 'vizWidget'].map(tintOf));
  // Each box has its kind's icon before its name, and each brick's a code mark after it, with an
  // icon of its own
  const codeMarks = boxes.getByTestId('box-code-mark');
  await expect(boxes.locator('svg:not([data-testid="box-code-mark"] svg)')).toHaveCount(11);
  await expect(codeMarks).toHaveCount(await graph.locator('[data-tour="graph-node"][data-kind="function"]').count());
  await expect(codeMarks.locator('svg')).toHaveCount(await codeMarks.count());

  // A brick's tooltip has its name and its module, in the graph alone too, where a box selects nothing
  await showView(page, 'Graph');
  // Its minimap's boxes in their bricks' icons' colours, Mantine's orange 7, green 8 and blue 7
  await graph.getByRole('button', { name: 'Show the minimap' }).click();
  await expect(graph.locator('[data-tour="graph-view-minimap"] rect')).toHaveCount(11);
  const fills = await graph.locator('[data-tour="graph-view-minimap"] rect').evaluateAll((all) => all.map((rect) => getComputedStyle(rect).fill));
  expect(new Set(fills)).toEqual(new Set(['rgb(247, 103, 7)', 'rgb(47, 158, 68)', 'rgb(28, 126, 214)']));
  const brick = graph.locator('[data-tour="graph-node"][data-kind="function"]').first();
  await brick.hover();
  // The brick's own, as the split's control's, under the pointer since Graph, can still be fading out
  const tooltip = page.getByRole('tooltip', { name: (await brick.textContent())! });
  await expect(tooltip).toBeVisible();
  // Its name, its module, and that a click shows its code
  await expect(tooltip.locator('p')).toHaveText([(await brick.textContent())!, /\S/, 'Click to see its code']);

  // Hidden, and still after a reload, until the graph's control shows it again
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await graph.getByRole('button', { name: 'Hide the box colors' }).click();
  await expect(legend).toHaveCount(0);
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await page.reload();
  await page.locator('#snapshot-shown').waitFor({ state: 'attached' });
  await showView(page, 'Graph');
  await expect(boxes).toHaveCount(11);
  await expect(legend).toHaveCount(0);
  await toggle.click();
  await expect(legend).toBeVisible();
});

test("a dagboard's graph, once shown, draws none of its boxes, wires or controls over the dagboard with Graph off, takes no focus or click there, and shows again as it was left, as the dagboard does after the graph alone", async ({ page }) => {
  await openSample(page, PRICES);
  await page.locator('[data-tip-set="dagboard-view"]').getByRole('button', { name: 'Got it' }).click();
  const pane = page.locator('[data-tour="dagboard-graph-pane"]');
  const graph = pane.locator('[data-tour="dagboard-graph"]');
  const boxes = graph.locator('[data-box-place]');
  const ofGraph = graph.locator('[data-box-place], [data-wire-id], [data-tour="graph-view-controls"]');
  const charts = page.locator('[data-tour="dagboard-pane"] [data-tour^="viz-widget-"]');
  // What the browser draws of them, where a pane that was only `visibility: hidden` once showed
  // boxes that said they were visible themselves; checkVisibility() reads what's skipped.
  const drawn = (each: Locator) => each.evaluateAll((all) => all.filter((element) => element.checkVisibility()).length);
  const viewport = graph.locator('[data-tour="graph-view-pane"] > div');
  const transform = () => viewport.evaluate((element) => (element as HTMLElement).style.transform);

  // The split, with the graph moved from where it was fitted
  await showView(page, 'Split');
  await expect(boxes).toHaveCount(11);
  await expect.poll(() => drawn(boxes)).toBe(11);
  const flowPane = (await graph.locator('[data-tour="graph-view-pane"]').boundingBox())!;
  const fitted = await transform();
  await page.mouse.move(flowPane.x + 8, flowPane.y + 8);
  await page.mouse.down();
  await page.mouse.move(flowPane.x + 88, flowPane.y + 48, { steps: 5 });
  await page.mouse.up();
  await expect.poll(transform).not.toBe(fitted);
  const moved = await transform();
  const box = (await boxes.first().boundingBox())!;

  // Graph off: the graph stays, and none of it is drawn, focused or under the pointer
  await showView(page, 'Dagboard');
  await expect(boxes).toHaveCount(11);
  await expect.poll(() => drawn(ofGraph)).toBe(0);
  expect(await drawn(charts)).toBeGreaterThan(0);
  const focused = await boxes.first().evaluate((node) => {
    node.querySelector<HTMLElement>('[data-box-id]')!.focus();
    return node.contains(document.activeElement);
  });
  expect(focused, 'a box takes the focus').toBe(false);
  const hit = await page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-tour="dagboard-graph-pane"]') != null,
    { x: box.x + box.width / 2, y: box.y + box.height / 2 },
  );
  expect(hit, 'the graph under the pointer').toBe(false);

  // Graph on: the graph where it was left
  await showView(page, 'Split');
  await expect.poll(() => drawn(boxes)).toBe(11);
  expect(await transform()).toBe(moved);

  // The graph alone: the dagboard stays, and none of its charts is drawn, but in print, until the
  // split again
  await showView(page, 'Graph');
  await expect.poll(() => drawn(charts)).toBe(0);
  await expect.poll(() => drawn(boxes)).toBe(11);
  await page.emulateMedia({ media: 'print' });
  await expect.poll(() => drawn(charts)).toBeGreaterThan(0);
  await page.emulateMedia({ media: 'screen' });
  await expect.poll(() => drawn(charts)).toBe(0);
  await showView(page, 'Split');
  await expect.poll(() => drawn(charts)).toBeGreaterThan(0);
});

/** Drags the split's divider `by` pixels down, which makes the graph above it taller. */
async function dragDivider(page: Page, by: number): Promise<void> {
  const box = (await page.getByRole('separator', { name: 'Resize the graph' }).boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + by, { steps: 5 });
  await page.mouse.up();
}

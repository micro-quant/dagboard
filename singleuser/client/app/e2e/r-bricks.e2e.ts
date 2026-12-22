// R bricks in the release: an R brick computes in the webR hosts' frame, which the window
// opens only when the monoserver's R pool asks for the first host; a brick that calls library()
// fetches that package and the ones R loads with it, and no other, as a brick returning a
// nanotime and an integer64 fetches the R bridge's packages; a page that runs no R
// brick requests no webR file; and once an R brick has run, its webR files are cached, so an R brick
// computes offline after a reload. Those tests call the monoserver as the app does, on a port that
// a CONNECT message brings to its worker. A new brick's page offers R too: the user writes
// an R brick there, whose syntax error is marked, saves it, wires it into a dagboard, and the
// dagboard computes it, saved and after a reload. In Chromium, as the release's webR runs there
// first.
import { CONNECT } from '@microquant/contracts/rpc';
import type { Page, Request, Worker } from '@playwright/test';
import { computed, expect, openSample, test, waitForCached } from './fixtures.ts';
import { isWebR, PRICES } from './helpers.ts';

const BRICK = `#' Fits y on x.
#' @param n integer How many points
#' @return data.frame
handle <- function(n = 5L) {
  points <- data.frame(x = seq_len(n), y = 2 * seq_len(n) + 1)
  fit <- lm(y ~ x, points)
  data.frame(term = names(coef(fit)), estimate = round(unname(coef(fit)), 6))
}
`;

// A brick that loads one of R's recommended packages: survival imports Matrix, which imports lattice
const SURVIVAL = `#' Fits a Cox model on survival's own data.
#' @return data.frame
handle <- function() {
  library(survival)
  fit <- coxph(Surv(time, status) ~ age + sex, data = lung)
  data.frame(term = names(coef(fit)), estimate = round(unname(coef(fit)), 6))
}
`;

// A brick that returns what base R can't hold: a time to the nanosecond, a nanotime, and an
// int64 outside R's integers, bit64's integer64
const WIDE = `#' Returns a time to the nanosecond, and int64's largest.
#' @return list(when = POSIXct, count = integer)
handle <- function() {
  list(when = nanotime::as.nanotime("2024-01-02T03:04:05.123456789+00:00"), count = bit64::as.integer64("9223372036854775807"))
}
`;

const R = { org: '_root', bucket: 'lib', name: 'r' };

// What the user writes on the new brick's page: a line per tag, since Monaco indents nothing after them
const SHOUT = `#' Shouts
#' @param words character The words
#' @return character
handle <- function(words = "hi") toupper(words)
`;

/**
 * The page's monoserver worker, once the window has connected to it: a brick called before that,
 * as a reload's worker can be called, has no window to start its host in.
 */
async function monoserver(page: Page): Promise<Worker> {
  await expect.poll(() => page.workers().some((worker) => worker.url().includes('monoserver.worker')), { timeout: 60_000 }).toBe(true);
  const worker = page.workers().find((worker) => worker.url().includes('monoserver.worker'))!;
  await expect
    .poll(() => worker.evaluate(() => (globalThis as { mqState?: () => string }).mqState?.() ?? 'no state'), {
      message: "the monoserver's state, until the window has connected",
      timeout: 60_000,
    })
    .toMatch(/^the pool: /);
  return worker;
}

/** The R brick's answer: ComputeCode's response, or its error's message. */
async function computeR(page: Page, brick = BRICK): Promise<unknown> {
  return (await monoserver(page)).evaluate(async ({ connect, code, runtimeEnvId }) => {
    const { port1, port2 } = new MessageChannel();
    self.dispatchEvent(new MessageEvent('message', { data: connect, ports: [port2] }));
    const answer = await new Promise<{ kind: string; value?: unknown; status?: { message: string } }>((resolve) => {
      port1.onmessage = ({ data }) => resolve(data);
      port1.postMessage({
        kind: 'call', id: 1, method: 'mq.faasd.FunctionService/ComputeCode', metadata: {}, stream: false,
        body: { runtimeEnvId, functionId: '_private/fit', code, inputs: { items: [] } },
      });
    });
    port1.close();
    return answer.kind === 'result' ? answer.value : answer.status?.message;
  }, { connect: CONNECT, code: brick, runtimeEnvId: R });
}

/** The package archives a page fetched, by package name, as the requests come in. */
function packagesFetched(page: Page): Set<string> {
  const fetched = new Set<string>();
  page.context().on('requestfinished', (request: Request) => {
    const file = /\/webr\/[^/]+\/packages\/(.+)_[^_]+\.tgz$/.exec(new URL(request.url()).pathname);
    if (file) {
      fetched.add(file[1]!);
    }
  });
  return fetched;
}

/** The fit's terms and estimates, from the data.frame the brick computed. */
const FIT = {
  functionId: '_private/fit',
  outputs: { items: [{ name: '', value: { dataframe: expect.objectContaining({ arrays: expect.any(Array) }) } }] },
};

test.describe('R bricks', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', "the release's webR runs in Chromium first");
  test.describe.configure({ timeout: 300_000 });

  test('compute in the webR hosts\' frame, which opens with the first R brick', async ({ page }) => {
    await page.goto('/~');
    await monoserver(page);
    await expect(page.locator('iframe[title="webR hosts"]')).toHaveCount(0);
    expect(await computeR(page)).toMatchObject(FIT);
    await expect(page.locator('iframe[title="webR hosts"]')).toHaveCount(1);
  });

  test("a brick that loads an R package fetches it and the ones R loads with it, and no other", async ({ page }) => {
    const fetched = packagesFetched(page);
    await page.goto('/~');
    await monoserver(page);
    expect(fetched.size).toBe(0);
    expect(await computeR(page, SURVIVAL)).toMatchObject(FIT);
    // survival, the package the brick loads, with Matrix and lattice, which R loads with it
    expect([...fetched].sort()).toEqual(['Matrix', 'lattice', 'survival']);
  });

  test("a brick returns a nanotime and an integer64, which fetch the R bridge's packages and the ones R loads with them", async ({ page }) => {
    const fetched = packagesFetched(page);
    await page.goto('/~');
    await monoserver(page);
    expect(await computeR(page, WIDE)).toMatchObject({
      outputs: {
        items: [
          { name: 'when', value: { scalar: { timestamp: '2024-01-02T03:04:05.123456789Z' } } },
          { name: 'count', value: { scalar: { int: '9223372036854775807' } } },
        ],
      },
    });
    // nanotime and bit64, with bit, Rcpp, RcppCCTZ, zoo and lattice, which R loads with them
    expect([...fetched].sort()).toEqual(['Rcpp', 'RcppCCTZ', 'bit', 'bit64', 'lattice', 'nanotime', 'zoo']);
  });

  test('a page that runs no R brick requests no webR file', async ({ page }) => {
    const requested: string[] = [];
    page.context().on('request', (request: Request) => requested.push(request.url()));
    await openSample(page, PRICES);
    await computed(page);
    await waitForCached(page);
    expect(requested.filter(isWebR)).toEqual([]);
    await expect(page.locator('iframe[title="webR hosts"]')).toHaveCount(0);
  });

  test('once an R brick has run, an R brick computes offline', async ({ page, server }) => {
    // As offline.e2e.ts installs the release
    await openSample(page, PRICES);
    await computed(page);
    await waitForCached(page);
    const fetched = new Set<string>();
    page.context().on('requestfinished', (request: Request) => {
      if (isWebR(request.url())) {
        fetched.add(new URL(request.url()).pathname);
      }
    });
    expect(await computeR(page)).toMatchObject(FIT);
    expect(fetched.size).toBeGreaterThan(0);
    // The Service Worker keeps each lazy file once its first fetch ends
    await expect
      .poll(() => page.evaluate(async (paths) => (await Promise.all(paths.map((path) => caches.match(path)))).filter((cached) => !cached).length, [...fetched]), {
        message: "the webR files that the Service Worker hasn't cached",
        timeout: 60_000,
      })
      .toBe(0);

    server.offline = true;
    await page.reload();
    expect(await computeR(page)).toMatchObject(FIT);
  });

  test('a user writes an R brick on a new brick\'s page, wires it into a dagboard, and it computes there, saved and reloaded', async ({ page }) => {
    // The new brick's page: R starts it from R's template
    await page.goto('/bricks/_new');
    const language = page.getByTestId('brick-language');
    await language.getByText('R', { exact: true }).click();
    const code = page.locator('.monaco-editor .view-lines');
    await expect(code).toContainText('handle <- function(n = 5L)');

    // Code that doesn't parse is marked where R's parser stops, and then the brick
    const editor = page.getByRole('textbox', { name: 'Code editor' });
    await editor.focus();
    const write = async (text: string) => {
      await page.keyboard.press('Control+A');
      await page.keyboard.insertText(text);
    };
    await write('handle <- function( {');
    await expect(page.locator('.monaco-editor .warning-decoration')).toHaveCount(1, { timeout: 120_000 });
    await write(SHOUT);
    await expect(page.locator('.monaco-editor .warning-decoration')).toHaveCount(0, { timeout: 60_000 });
    await page.getByRole('button', { name: 'Save' }).click();
    const dialog = page.getByRole('dialog', { name: 'Save Logic Brick' });
    await dialog.getByRole('textbox', { name: 'Name' }).fill('shout');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page).toHaveURL(/\/bricks\/shout/);
    await expect(page.getByTestId('brick-language')).toHaveText('R');

    // A dagboard of Words, shouted by the R brick into Shout
    await page.goto('/~');
    await page.getByRole('link', { name: 'DIY from scratch' }).click();
    await page.locator('[data-first-app="offer"]').getByRole('button', { name: 'Not now' }).click();
    await page.locator('[data-tip-set="dagboard-edit"]').getByRole('button', { name: "Don't show tips" }).click();
    const menu = page.locator('[data-tour="dagboard-add-menu"]').getByRole('menuitem');
    const plus = page.locator('[data-tour="dagboard-add-floating"]');
    const node = page.getByRole('dialog').filter({ has: page.locator('[data-tour="node-editor-save-button"]') });
    const add = async (kind: 'Input Brick' | 'Logic Brick' | 'Viz Brick') => {
      await plus.click();
      await menu.filter({ hasText: kind }).first().click();
    };
    const link = async (slot: string, source: string | RegExp) => {
      await node.locator(`[data-tour="input-slot-connector-${slot}"]`).click();
      await page.getByRole('option', { name: source }).click();
    };
    const save = async () => {
      await node.locator('[data-tour="node-editor-save-button"]').click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    };
    await add('Input Brick');
    await page.locator('[data-tour="input-widget-card-text-input"]').click();
    await node.getByPlaceholder('Label').fill('Words');
    await save();
    await add('Logic Brick');
    await page.getByRole('dialog', { name: 'Select Logic Brick' }).getByPlaceholder('Logic Brick ID').fill('shout');
    const option = page.getByRole('option', { name: /shout/ });
    await expect(option.getByTestId('brick-language')).toHaveText('R');
    await option.click();
    await link('words', 'Words');
    await save();
    await add('Viz Brick');
    await page.locator('[data-tour="input-widget-card-text-output"]').click();
    await node.getByPlaceholder('Label').fill('Shout');
    await link('', /shout/);
    await save();
    await page.locator('[data-tour="dagboard-toolbar-edit"]').click();
    const shout = async (words: string) => {
      const input = page.getByRole('textbox', { name: 'Words' });
      await input.fill(words);
      await input.press('Enter');
      await expect(page.locator('[data-tour^="viz-widget-"]').filter({ hasText: 'Shout' })).toContainText(words.toUpperCase(), { timeout: 120_000 });
    };
    await shout('hello');

    // Saved, and again after a reload
    await page.getByRole('group', { name: 'Unsaved changes' }).getByRole('button', { name: 'Save' }).click();
    await page.locator('input[data-tour="save-dashboard-name-input"]').fill('Shouting');
    await page.locator('[data-tour="save-dashboard-form-save-button"]').click();
    await expect(page).toHaveURL(/\/dagboards\/Shouting/);
    await page.reload();
    await shout('again');
  });
});

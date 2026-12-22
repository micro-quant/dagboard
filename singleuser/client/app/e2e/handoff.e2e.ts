// The hand-off, for "Open in dagboard.ai" from the hosted connector's chat frame,
// on the release built for a fake site (siteUrl()), which these tests serve: a fake AI
// client's page there frames a fake chat frame, which on Go opens the app's handoff.html in a new
// tab, with its text in the fragment, posts it the file the user picked, and says what the page
// answered. The file opens in the conversion in that tab, with the text as its prompt, after Set up
// AI; the page refuses a file over 20 MB, and closes; and opened by no page, as a link the client
// opens itself, it opens /new with its text, which waits in the prompt behind Set up AI. The
// fixtures check that no request leaves the app's origin but for the site's.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { HANDOFF_GIVE, HANDOFF_KEPT, HANDOFF_PAGE_FILE, HANDOFF_READY, HANDOFF_REFUSED, handOffFragment } from '@microquant/contracts/handoff';
import type { Page } from '@playwright/test';
import { NOTEBOOK } from './conversion.ts';
import { expect, siteUrl, test } from './fixtures.ts';

const KEY = 'sk-ant-api03-e2e-test-key-0123456789';
const PROMPT = 'One region at a time, with a chart of the weekly totals';

/** The fake AI client's page, which frames the chat frame. */
const CLIENT_PAGE = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Fake AI client</title></head>
  <body><iframe src="/frame" title="dagboard.ai"></iframe></body>
</html>`;

/** The fake chat frame, which hands off the file picked in it to the app at `app`, with PROMPT, on Go. */
const framePage = (app: string) => `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Fake chat frame</title></head>
  <body>
    <input type="file" aria-label="Your file">
    <button type="button">Go</button>
    <script>
      const app = ${JSON.stringify(app)};
      const origin = new URL(app).origin;
      document.querySelector('button').addEventListener('click', () => {
        const file = document.querySelector('input').files[0];
        const tab = window.open(app + ${JSON.stringify(HANDOFF_PAGE_FILE)} + '#' + ${JSON.stringify(handOffFragment({ prompt: PROMPT }))});
        window.addEventListener('message', ({ source, origin: from, data }) => {
          if (source !== tab || from !== origin) return;
          if (data.type === ${JSON.stringify(HANDOFF_READY)}) {
            tab.postMessage({ type: ${JSON.stringify(HANDOFF_GIVE)}, file }, origin);
          } else if (data.type === ${JSON.stringify(HANDOFF_KEPT)}) {
            document.body.dataset.kept = data.id;
          } else if (data.type === ${JSON.stringify(HANDOFF_REFUSED)}) {
            document.body.dataset.refused = data.reason;
          }
        });
      });
    </script>
  </body>
</html>`;

/** Serves the client's page and its chat frame at the site's origin, which the release's hand-off page takes a file from. */
async function serveSite(app: string): Promise<Server> {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(req.url === '/frame' ? framePage(app) : CLIENT_PAGE);
  });
  await new Promise<void>((done) => server.listen(Number(new URL(siteUrl()).port), '127.0.0.1', done));
  expect(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`).toBe(siteUrl());
  return server;
}

let site: Server | undefined;

test.afterEach(async () => {
  await new Promise((done) => (site ? site.close(done) : done(undefined)));
  site = undefined;
});

/** The fake chat frame, in the fake client's page. */
const chatFrame = (page: Page) => page.frameLocator('iframe[title="dagboard.ai"]');

/** Picks `files` in the fake chat frame and presses Go, and answers the app's tab it opens. */
async function handOff(page: Page, files: Parameters<Page['setInputFiles']>[1]): Promise<Page> {
  await page.goto(siteUrl());
  await chatFrame(page).getByLabel('Your file').setInputFiles(files);
  const [tab] = await Promise.all([page.waitForEvent('popup'), chatFrame(page).getByRole('button', { name: 'Go' }).click()]);
  return tab;
}

test("a file picked in a chat frame opens in the app's conversion, in a new tab, with the frame's text as its prompt", async ({ page, server }) => {
  site = await serveSite(server.url);
  const app = await handOff(page, NOTEBOOK);

  // The app, at its home with the fragment gone, and the frame told the file's id
  await expect(app).toHaveURL(`${server.url}~`);
  await expect(chatFrame(page).locator('body')).toHaveAttribute('data-kept', /^[0-9a-f-]{36}$/);
  // No AI is set up, so the conversion is the Set up AI dialog, whose Continue goes on to it
  const setUpAi = app.getByRole('dialog', { name: 'Set up AI' });
  // The AI built into dagboard.ai, among the ways the dialog offers
  await setUpAi.locator('[data-way="dagboard-to-ai"]').click();
  await setUpAi.locator('input[type="password"]').fill(KEY);
  await setUpAi.getByRole('button', { name: 'Continue', exact: true }).click();
  const modal = app.getByRole('dialog', { name: 'Convert a notebook or code' });
  await expect(modal).toHaveCount(1);
  await expect(app.getByRole('dialog')).toHaveCount(1);
  await expect(modal.getByTestId('code-import-code')).toHaveText(/^sales_report\.ipynb/);
  await expect(modal.locator('textarea')).toHaveValue(PROMPT);
  await expect(modal.getByRole('button', { name: 'Convert' })).toBeEnabled();
});

test('the hand-off page refuses a file over 20 MB, keeps nothing and closes', async ({ page, server }) => {
  site = await serveSite(server.url);
  const tab = await handOff(page, { name: 'big.csv', mimeType: 'text/csv', buffer: Buffer.alloc(21 * 1024 * 1024, 'a') });
  await expect(chatFrame(page).locator('body')).toHaveAttribute('data-refused', 'big.csv is over the 20 MB a file can be.');
  await expect.poll(() => tab.isClosed()).toBe(true);
  await expect(page).toHaveURL(siteUrl());
});

test("the hand-off page, opened by no page, opens /new with its text, which waits in the home's prompt, behind Set up AI", async ({ page, server }) => {
  await page.goto(`/${HANDOFF_PAGE_FILE}#${handOffFragment({ prompt: PROMPT, provider: 'anthropic' })}`);
  await expect(page).toHaveURL(`${server.url}~`);
  const setUpAi = page.getByRole('dialog', { name: 'Set up AI' });
  await expect(setUpAi.getByRole('button', { name: 'Start building' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'What do you want to dagboard?' })).toHaveValue(PROMPT);
});

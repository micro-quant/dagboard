// A host that doesn't send the app's headers, as a plain static server that serves the
// release: the Pyodide hosts' frame comes without its sandbox, so no brick can run, and the app
// says so in one notice, with a link to the hosting docs, as soon as it opens. The page is on
// that server's own origin, so it gets a context of its own, which the fixtures don't watch, and
// which reaches the default sources' repos on the fake GitHub, as the fixtures' contexts do.
import { serveApp, type Server } from '../browser/serve.ts';
import { HOSTING_DOCS } from '../src/hosting-notice.tsx';
import { defaultRepos, expect, releaseFolder, test } from './fixtures.ts';

test("says once that the site isn't set up to run bricks when its server sends none of the app's headers", async ({ ownBrowser, fakeHosts }) => {
  let bare: Server | undefined;
  const context = await ownBrowser.newContext(await defaultRepos(fakeHosts));
  try {
    bare = await serveApp(releaseFolder(), { headers: false });
    const page = await context.newPage();
    await page.goto(`${bare.url}~`);
    const notice = page.getByText("This site isn't set up to run bricks: its server doesn't send the headers dagboard.ai needs.");
    await expect(notice).toBeVisible();
    await expect(notice).toHaveCount(1);
    await expect(page.getByRole('link', { name: 'How to host it' })).toHaveAttribute('href', HOSTING_DOCS);
    expect(await page.evaluate(() => crossOriginIsolated)).toBe(false);
  } finally {
    await context.close();
    await bare?.close();
  }
});

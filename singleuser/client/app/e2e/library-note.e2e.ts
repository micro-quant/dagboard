// The note for a dagboard built with an older library on the release, in its own browser and
// a new, empty context: a sample as the app ships it, built with the app's library, opens with none;
// one whose bundle's runtime lock names the library of 2026.3.1, as an app that built the library
// into its Python runtime wrote it, opens under the note, which names
// the app's library, says the app can't tell every brick that changed, since the releases it
// ships start later, and links to the notes of the app's release, calendar or semver, and closes. The bundle's
// fetched with no Service Worker in between, which a route can't fake. The fixtures check that no
// request leaves the origin.
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { computed, expect, openSample, test } from './fixtures.ts';
import { PRICES } from './helpers.ts';

const POSITIONS = 'positions-from-a-file';

// The library's packages, which a runtime lock lists with their versions
const LIBRARY = ['microquant-brickutils', 'microquant-examples'];

/**
 * A bundle in format v1 whose runtime lock names the library's packages at `version`. The app's
 * runtimes hold no library, which comes from the default sources, so its own bundles' locks name
 * none: the Python runtime gets them, as an app that built them into it listed them.
 */
function withLibrary(bundle: Buffer, version: string): Buffer {
  const files = unzipSync(bundle);
  const manifest = JSON.parse(strFromU8(files['manifest.json']!)) as {
    runtimes: { language?: string; dependencies: { name: string; version: string }[] }[];
  };
  const python = manifest.runtimes.find(({ language }) => language === 'python');
  if (python === undefined) {
    throw new Error(`The bundle's runtime lock has no Python runtime: ${JSON.stringify(manifest.runtimes)}`);
  }
  python.dependencies = [...python.dependencies.filter(({ name }) => !LIBRARY.includes(name)), ...LIBRARY.map((name) => ({ name, version }))];
  files['manifest.json'] = strToU8(JSON.stringify(manifest));
  return Buffer.from(zipSync(files));
}

test("a sample built with an older library opens under the note, which names the app's, and one as the app ships it with none", async ({ newContext }) => {
  const context = await newContext({ serviceWorkers: 'block' });
  // The release names its bundle by its hash
  await context.route(
    (url) => url.pathname.startsWith(`/samples/${POSITIONS}`) && url.pathname.endsWith('.zip'),
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: withLibrary(await response.body(), '2026.3.1') });
    },
  );
  const page = await context.newPage();
  await openSample(page, PRICES);
  await computed(page);
  await expect(page.getByTestId('library-note')).toHaveCount(0);

  await openSample(page, POSITIONS);
  const note = page.getByTestId('library-note');
  await expect(note).toBeVisible();
  await expect(note).toContainText('Built with an older library');
  await expect(note).toContainText(/Positions from a file was built with the library of 2026\.03, and this app has (20\d\d\.\d\d|v\d+\.\d+\.\d+)/);
  // The releases the app ships start later, so it can't tell every brick that changed since. It
  // names the ones its releases' changes list, as library 1.2.1's does since 1.2.0
  await expect(note).toContainText(/The app doesn't know (the library's releases|every release of the library) since 2026\.03, so/);
  await expect(note.getByRole('link', { name: /What's new in/ })).toHaveAttribute('href', /^https:\/\/github\.com\/micro-quant\/dagboard\/releases\/tag\/library\/(20\d\d\.\d+\.\d+|v\d+\.\d+\.\d+)$/);
  // It still runs
  await computed(page);
  await note.getByRole('button', { name: 'Close' }).click();
  await expect(note).toHaveCount(0);
});

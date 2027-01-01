// Installing an outside widget package on the release: Settings' Widgets section takes
// no package file the user picks, only a package by its name from a source. npm's public
// registry, added as a source, and the publishers the user allows stay after a
// reload. The SDK's example package installs by its name from a fake npm registry only once its
// scope is allowed, with a provenance attestation from the fake Sigstore whose trusted root the
// release has (global-setup.ts), checked against the registry's SHA-512. Install first shows the
// package with what the scan of its script and stylesheet found, and installs that file only once
// the user agrees, with its name, version, SHA-256 and the repo and commit it was built
// from, linked, and it stays installed after a reload; a package without provenance is refused,
// and removing the source keeps the package. The Input
// Brick selector lists its widget beside the built-in ones, marked with its package, and a new
// dagboard draws it in its sandboxed frame. The app's flag hides Package registries, Publishers and
// Install from npm until this browser turns it on, so the tests turn it on first, and off
// again to check that an installed package still draws; removed, the dagboard keeps its brick, with a
// placeholder, and the selector no longer lists it. The fixtures check that no other request
// leaves the origin. Settings has Widgets only once this browser's flag turns it on, which the tests
// do; while that section is off, until the workspace's own widgets replace the packages installed
// there, the tests are skipped with it.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserContextOptions, Page } from '@playwright/test';
import { NPM_SOURCES_KEY, WIDGETS_SETTINGS_KEY } from '../src/flags.ts';
import { expect, NPM_REGISTRY, releaseSigstore, test, type FakeHosts } from './fixtures.ts';

test.skip(true, "Settings → Widgets is off until the workspace's own widgets replace the packages installed there");

/** The SDK's folder. */
const SDK = fileURLToPath(new URL('../../../../common/client/widget-sdk/', import.meta.url));

/** The SDK's example package file, built, and its SHA-256. */
let out: string;
let file: string;
let sha256: string;

test.beforeAll(() => {
  out = mkdtempSync(join(tmpdir(), 'widget-install-'));
  const built = spawnSync(
    process.execPath,
    ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'build/package.ts', join(SDK, 'examples', 'text-input'), '--out', out],
    { cwd: SDK, stdio: 'inherit' },
  );
  expect(built.status, "the example package's build").toBe(0);
  file = join(out, readdirSync(out).find((name) => name.endsWith('.tgz'))!);
  sha256 = createHash('sha256').update(readFileSync(file)).digest('hex');
});

test.afterAll(() => rmSync(out, { recursive: true, force: true }));

/** The example package's name. */
const NAME = '@microquant/example-text-input';
/** A package of the same scope that the fake registry has without provenance. */
const UNATTESTED = '@microquant/unattested';
/** The repo and commit the example package's provenance names. */
const REPOSITORY = 'https://github.com/micro-quant/dagboard';
const COMMIT = 'c0ffee'.repeat(6) + 'c0ff';

/**
 * Opens the Settings dialog at Widgets, from the sidebar's gear or the rail's, as a dagboard's page
 * shows the sidebar, with the app's flag that shows that section on.
 */
async function openWidgets(page: Page, from: 'rail' | 'sidebar'): Promise<void> {
  await page.evaluate((key) => localStorage.setItem(key, 'on'), WIDGETS_SETTINGS_KEY);
  await page.getByTestId(from === 'rail' ? 'sidebar-rail' : 'sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Widgets/ }).click();
  await expect(page.getByTestId('settings-section')).toContainText('More widgets, installed by package name');
}

/** The example package's tarball and its attestations, as the fake registry names them. */
const TARBALL_URL = `${NPM_REGISTRY}/${NAME}/-/example-text-input-0.1.0.tgz`;
const ATTESTATIONS_URL = `${NPM_REGISTRY}/-/npm/v1/attestations/${NAME}@0.1.0`;

/**
 * npm's registry, faked for a context made with `options`: it has the example package, at 0.1.0 and
 * as its latest, maintained by microquant-bot, with a provenance attestation from the release's fake Sigstore,
 * and UNATTESTED, with none; `asked` gets the URLs asked for. A fake host, since the monoserver's
 * worker downloads the package, which `context.route` can't fake in WebKit.
 */
async function fakeNpm(fakeHosts: FakeHosts): Promise<{ options: BrowserContextOptions; asked: string[] }> {
  const tarball = readFileSync(file);
  const sha512 = createHash('sha512').update(tarball).digest('base64');
  const sigstore = await releaseSigstore();
  const attestations = JSON.stringify(await sigstore.attest({ name: NAME, version: '0.1.0', sha512, repository: REPOSITORY, commit: COMMIT }));
  const cors = { 'access-control-allow-origin': '*' };
  const json = { ...cors, 'content-type': 'application/json' };
  const version = (name: string, dist: Record<string, unknown>) =>
    JSON.stringify({ name, version: '0.1.0', maintainers: [{ name: 'microquant-bot', email: 'bot@microquant.example.com' }], dist });
  const asked: string[] = [];
  const options = await fakeHosts([NPM_REGISTRY], ({ href: url }) => {
    asked.push(url);
    const dist = { tarball: TARBALL_URL, integrity: `sha512-${sha512}` };
    if (url === `${NPM_REGISTRY}/${NAME}/latest` || url === `${NPM_REGISTRY}/${NAME}/0.1.0`) {
      const provenance = { url: ATTESTATIONS_URL, provenance: { predicateType: 'https://slsa.dev/provenance/v1' } };
      return { headers: json, body: version(NAME, { ...dist, attestations: provenance }) };
    } else if (url === `${NPM_REGISTRY}/${UNATTESTED}/latest`) {
      return { headers: json, body: version(UNATTESTED, dist) };
    } else if (url === ATTESTATIONS_URL) {
      return { headers: json, body: attestations };
    } else if (url === TARBALL_URL) {
      return { headers: { ...cors, 'content-type': 'application/octet-stream' }, body: tarball };
    }
    return { status: 404, headers: json, body: JSON.stringify({ error: 'Not found' }) };
  });
  return { options, asked };
}

/** Allows packages from `publisher`, in Settings' Widgets section. */
async function allowPublisher(page: Page, publisher: string): Promise<void> {
  await page.getByTestId('publisher').fill(publisher);
  await page.getByTestId('allow-publisher').click();
  await expect(page.getByTestId('allowed-publisher').filter({ hasText: publisher })).toContainText('npm scope, allowed on');
}

/** Types a package's name in Install from npm, and asks to install it, which checks it first. */
async function install(page: Page, name: string): Promise<void> {
  await page.getByTestId('npm-package').fill(name);
  await page.getByTestId('install-from-npm').click();
}

/** Installs the example package as checked, once the scan of its code has found nothing to flag. */
async function installChecked(page: Page): Promise<void> {
  const checked = page.getByTestId('npm-checked');
  await expect(checked.getByTestId('code-findings')).toContainText('It found nothing to flag in its files.');
  await checked.getByTestId('install-checked').click();
  await expect(page.getByTestId('npm-installed')).toHaveText(`Installed ${NAME} 0.1.0 from npm.`);
  await expect(checked).toHaveCount(0);
}

/**
 * Adds npm's registry as a source, in Settings' Widgets section, allows the example package's
 * scope, and installs the example package from it.
 */
async function installFromNpm(page: Page): Promise<void> {
  await page.getByTestId('add-npm-source').click();
  await expect(page.getByTestId('package-source')).toContainText("npm's public registry");
  await allowPublisher(page, '@microquant');
  await install(page, NAME);
  await installChecked(page);
}

/** Turns the app's flag for Package registries, Publishers and Install from npm on, or back off, in this browser, for the next page. */
async function npmSources(page: Page, on: boolean): Promise<void> {
  await page.evaluate(([key, on]) => (on ? localStorage.setItem(key, 'on') : localStorage.removeItem(key)), [NPM_SOURCES_KEY, on] as const);
  await page.reload();
}

/** Opens a new dagboard's Input Brick selector, from the + at the canvas's corner. */
async function addInput(page: Page): Promise<void> {
  await page.locator('[data-tour="dagboard-add-floating"]').click();
  await page.locator('[data-tour="dagboard-add-input"]').click();
}

test("Settings' Widgets section takes no package file, and a package installs from npm by its name once npm's registry is a source and its publisher allowed, with provenance", async ({ fakeHosts, newContext }) => {
  const { options, asked } = await fakeNpm(fakeHosts);
  const page = await (await newContext(options)).newPage();
  await page.goto('/~');
  // Off by default: no Package registries, Publishers or Install from npm
  await openWidgets(page, 'sidebar');
  const section = page.getByTestId('settings-section');
  await expect(section).toContainText("This app doesn't offer a package registry yet.");
  await expect(page.getByTestId('add-npm-source')).toHaveCount(0);
  await expect(page.getByTestId('npm-package')).toHaveCount(0);
  await npmSources(page, true);
  await openWidgets(page, 'sidebar');
  await expect(section).toContainText('from a package registry you add and a publisher you allow.');
  await expect(page.getByTestId('no-widgets')).toBeVisible();
  await expect(section.locator('input[type="file"]')).toHaveCount(0);
  await expect(section.getByText('Install from a file')).toHaveCount(0);
  // No source until the user adds one, and nothing is downloaded until then
  await expect(page.getByTestId('no-package-sources')).toBeVisible();
  await expect(page.getByTestId('no-publishers')).toBeVisible();
  await expect(page.getByTestId('npm-package')).toBeDisabled();
  await expect(page.getByTestId('npm-source-needed')).toBeVisible();
  expect(asked).toEqual([]);

  // With no publisher allowed, the package is refused before its tarball is downloaded
  await page.getByTestId('add-npm-source').click();
  await expect(page.getByTestId('package-source')).toContainText("npm's public registry");
  await expect(page.getByTestId('npm-publisher-needed')).toBeVisible();
  await install(page, NAME);
  await expect(page.getByTestId('npm-install-failed')).toHaveText(
    `Couldn't install the package: ${NAME}@0.1.0 isn't from a publisher you allow: allow its scope, @microquant, or a maintainer, microquant-bot`,
  );
  expect(asked).not.toContain(TARBALL_URL);

  await allowPublisher(page, '@microquant');
  await expect(page.getByTestId('npm-publisher-needed')).toHaveCount(0);
  // Install shows the package, where it was built and what the scan of its code found, and installs nothing yet
  await install(page, NAME);
  const checked = page.getByTestId('npm-checked');
  await expect(checked).toContainText(`${NAME} 0.1.0`);
  await expect(checked.getByTestId('widget-provenance')).toHaveText(
    `Built from github.com/micro-quant/dagboard at ${COMMIT.slice(0, 12)}, per its provenance.`,
  );
  await expect(page.getByTestId('install-from-npm')).toBeDisabled();
  await expect(page.getByTestId('no-widgets')).toBeVisible();
  expect(asked.slice(-3)).toEqual([`${NPM_REGISTRY}/${NAME}/latest`, ATTESTATIONS_URL, TARBALL_URL]);
  // Its own Install installs that version, downloaded and checked again, and only the file the scan read
  await installChecked(page);
  expect(asked.slice(-3)).toEqual([`${NPM_REGISTRY}/${NAME}/0.1.0`, ATTESTATIONS_URL, TARBALL_URL]);
  const installed = page.getByTestId('installed-widget');
  await expect(installed).toHaveCount(1);
  await expect(installed).toContainText('Example Text Input, an input. Licence: LicenseRef-microQuant.');
  await expect(installed).toContainText(`From registry.npmjs.org/${NAME}, on`);
  await expect(installed).toContainText(`SHA-256 ${sha256.slice(0, 12)}…`);
  await expect(installed.getByTitle(sha256)).toBeVisible();
  const provenance = installed.getByTestId('widget-provenance');
  await expect(provenance).toHaveText(`Built from github.com/micro-quant/dagboard at ${COMMIT.slice(0, 12)}, per its provenance.`);
  await expect(provenance.getByRole('link', { name: 'github.com/micro-quant/dagboard' })).toHaveAttribute('href', REPOSITORY);
  await expect(provenance.getByRole('link', { name: COMMIT.slice(0, 12) })).toHaveAttribute('href', `${REPOSITORY}/commit/${COMMIT}`);
  await expect(installed.getByTestId('widget-not-verified')).toHaveCount(0);

  // A package of an allowed scope without provenance is refused, as is one the registry hasn't
  await install(page, UNATTESTED);
  await expect(page.getByTestId('npm-install-failed')).toHaveText(
    `Couldn't install the package: ${UNATTESTED}@0.1.0 has no provenance attestation, which links a package to the repo and commit it was built from`,
  );
  await install(page, '@microquant/nothing');
  await expect(page.getByTestId('npm-install-failed')).toHaveText("Couldn't install the package: registry.npmjs.org has no package @microquant/nothing");
  await expect(installed).toHaveCount(1);

  // The source, the publisher and the package are kept with the workspace, and Remove takes the source away again, keeping the package
  await page.reload();
  await openWidgets(page, 'sidebar');
  await expect(page.getByTestId('package-source')).toContainText('registry.npmjs.org, added on');
  await expect(page.getByTestId('allowed-publisher')).toContainText('@microquant');
  await expect(installed).toContainText(`${NAME} 0.1.0`);
  await expect(installed.getByTestId('widget-provenance')).toBeVisible();
  await page.getByTestId('remove-package-source').click();
  await expect(page.getByTestId('no-package-sources')).toBeVisible();
  await expect(page.getByTestId('add-npm-source')).toBeVisible();
  await expect(installed).toContainText(`${NAME} 0.1.0`);
});

test("a widget package installed from npm is listed and drawn beside the built-in ones, with the flag off too, until it's removed", async ({ fakeHosts, newContext }) => {
  const { options } = await fakeNpm(fakeHosts);
  const page = await (await newContext(options)).newPage();
  await page.goto('/~');
  await npmSources(page, true);
  await openWidgets(page, 'sidebar');
  await installFromNpm(page);
  await page.keyboard.press('Escape');

  // With the flag off, it's still listed, with its provenance, and Package registries, Publishers and Install from npm are hidden
  await npmSources(page, false);
  await openWidgets(page, 'sidebar');
  await expect(page.getByTestId('add-npm-source')).toHaveCount(0);
  await expect(page.getByTestId('publisher')).toHaveCount(0);
  await expect(page.getByTestId('npm-package')).toHaveCount(0);
  await expect(page.getByTestId('installed-widget')).toContainText(`${NAME} 0.1.0`);
  await expect(page.getByTestId('installed-widget').getByTestId('widget-provenance')).toBeVisible();
  await page.keyboard.press('Escape');

  // A new dagboard's selector lists it, marked with its package, and the dagboard draws it in its frame
  await page.getByRole('link', { name: 'DIY from scratch' }).click();
  await expect(page.locator('[data-tour="dagboard-toolbar-edit"]')).toHaveAttribute('aria-pressed', 'true');
  await addInput(page);
  const example = page.locator('[data-tour="input-widget-card-example-text-input"]');
  await expect(example.getByTestId('widget-source')).toHaveText(`${NAME} 0.1.0`);
  await expect(page.locator('[data-tour="input-widget-card-text-input"]').getByTestId('widget-source')).toHaveText('Built-in');
  await example.click();
  await page.locator('[data-tour="node-editor-save-button"]').click();
  // In edit mode, as a built-in input is: widget-frame.e2e.ts types in it
  await expect(page.frameLocator('iframe[title="Example Text Input"]').getByRole('textbox')).toBeVisible();

  // Removed, the dagboard keeps its brick, with a placeholder, and the selector no longer lists it
  await openWidgets(page, 'rail');
  await page.getByTestId('remove-widget').click();
  const asking = page.getByTestId('confirm-remove-widget');
  await expect(asking).toContainText(`Remove ${NAME}?`);
  await asking.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByTestId('no-widgets')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('iframe[title="Example Text Input"]')).toHaveCount(0);
  await expect(page.getByText("This brick isn't available here.")).toBeVisible();
  await addInput(page);
  await expect(page.locator('[data-tour="input-widget-card-text-input"]')).toBeVisible();
  await expect(page.locator('[data-tour="input-widget-card-example-text-input"]')).toHaveCount(0);
});

// Helpers for the e2e files whose workspace pins a git library's commit, in Chromium, whose windows
// can pick a folder: contexts whose GitHub answers only the repos a test names, the folder the
// picker gives, and a workspace whose dagboard pins a commit of ada/rates. Until the app's picker
// offers a git library's bricks in another source's dagboard, the pin is made as the monoserver
// makes it, in Node: a dagboard built in the app with a brick of the workspace, exported, moves onto
// the same brick in a repo on a fake GitHub, which pins its commit.
import { createHash } from 'node:crypto';
import { EXPORT_BUNDLE, IMPORT_BUNDLE } from '@microquant/contracts/bundles';
import { pyprojectText } from '@microquant/contracts/repo-layout';
import { SOURCES_ADD } from '@microquant/contracts/sources';
import { createRouter } from '@microquant/monoserver/router';
import { GitSources } from '@microquant/monoserver/sources';
import { EmptyDriver, ObjectStore, OverlayDriver } from '@microquant/monoserver/store';
import type { BrowserContext, Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import type { FakeGitHub } from '@microquant/monoserver/repo-fakes';
import { expect, GIT_HOSTS, type FakeHosts } from './fixtures.ts';
import { encoded, repoAnswer, WORKSPACE_REPO } from './helpers.ts';

/** The folder the tests' picker gives by default, in the origin's private file system. */
export const FOLDER = 'workspace';
/** The git library whose commit the dagboard pins. */
export const REPO = 'github.com/ada/rates';
export const COMMIT = 'e2e5'.repeat(10);
export const LOCK = '.dagboard/lock.json';
/** The token of the fake GitHub that holds the repos a workspace is kept in. */
export const TOKEN = 'e2e-token-of-ada-for-the-workspace-repo';
/** The workspace's brick, `shout`, on one line, since Monaco indents what's typed after a colon. */
const SHOUT = 'def handle(txt: str) -> str: return txt.upper() + "!"';
const DAGBOARD = { org: '_root', name: '_private', objectType: 'mq.dagboard.Dagboard' };
const blobSha = (bytes: Uint8Array) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

/**
 * Gives the folder `name` when the app asks for one: showDirectoryPicker can't be driven, and opens
 * no folder in headless mode, so it's in the origin's private file system, which Chromium lets the
 * app write without asking.
 */
export const pickFolder = (name: string) => {
  Object.assign(window, {
    showDirectoryPicker: async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true }),
  });
};

/** How GitHub answers a request for the library's repo, as a fetch does. */
export type LibraryRepo = (url: string) => Promise<Response>;

/**
 * A context whose GitHub answers nothing, with the requests it was sent; with `kept`, but for the
 * repos `kept` names there, which the workspace can be kept in, and with `library`, but for the
 * library's repo, whose requests it records apart, in `fetched`. Its picker gives `folder`.
 */
export async function offline(
  newContext: (options?: object) => Promise<BrowserContext>, fakeHosts: FakeHosts, kept?: FakeGitHub, library?: LibraryRepo,
  { folder = FOLDER, repos = [WORKSPACE_REPO] }: { folder?: string; repos?: string[] } = {},
) {
  const asked: string[] = [];
  const fetched: string[] = [];
  const keeps = (href: string) => repos.some((repo) => href === `${GIT_HOSTS[0]}/repos/${repo}` || href.startsWith(`${GIT_HOSTS[0]}/repos/${repo}/`));
  const context = await newContext(await fakeHosts(GIT_HOSTS, async (url, request, sent) => {
    const { href } = url;
    if (kept !== undefined && keeps(href)) return repoAnswer(kept, url, request, sent);
    if (library !== undefined && (href.startsWith(`${GIT_HOSTS[0]}/repos/ada/rates`) || href.startsWith(`${GIT_HOSTS[1]}/ada/rates/`))) {
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-expose-headers': '*' };
      if (request.method === 'OPTIONS') return { status: 204, headers: cors, body: '' };
      fetched.push(href);
      const answer = await library(href);
      return { status: answer.status, headers: { ...cors, ...Object.fromEntries(answer.headers) }, body: Buffer.from(await answer.arrayBuffer()) };
    }
    asked.push(href);
    return { status: 503, headers: { 'access-control-allow-origin': '*' }, body: 'GitHub is out of reach' };
  }));
  await context.addInitScript(pickFolder, folder);
  return { page: await context.newPage(), asked, fetched };
}

/** The files of the picker's folder `name`, by path. */
export function folderFiles(page: Page, name = FOLDER): Promise<[string, number[]][]> {
  return page.evaluate(async (name) => {
    type Folder = FileSystemDirectoryHandle & { entries(): AsyncIterable<[string, FileSystemDirectoryHandle | FileSystemFileHandle]> };
    const files: [string, number[]][] = [];
    const list = async (folder: Folder, prefix: string) => {
      for await (const [entry, handle] of folder.entries()) {
        if (handle.kind === 'directory') await list(handle as Folder, `${prefix}${entry}/`);
        else files.push([`${prefix}${entry}`, Array.from(new Uint8Array(await (await (handle as FileSystemFileHandle).getFile()).arrayBuffer()))]);
      }
    };
    await list((await (await navigator.storage.getDirectory()).getDirectoryHandle(name)) as Folder, '');
    return files.sort(([a], [b]) => (a < b ? -1 : 1));
  }, name);
}

/** Writes the files, by path, into the picker's folder `name`, making the folders on the way. */
export function writeToFolder(page: Page, files: [string, number[]][], name = FOLDER): Promise<void> {
  return page.evaluate(
    async ([name, files]) => {
      const top = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
      for (const [path, bytes] of files) {
        const parts = path.split('/');
        let folder = top;
        for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part, { create: true });
        const writable = await (await folder.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
        await writable.write(new Uint8Array(bytes));
        await writable.close();
      }
    },
    [name, files] as const,
  );
}

/**
 * Saves the workspace's brick `shout`, which shouts its text, and a new dagboard, Shouting, of an
 * input, Words, the brick, and a text output of its answer, Shout.
 */
export async function shoutingDagboard(page: Page): Promise<void> {
  await page.goto('/bricks/_new');
  const code = page.getByRole('textbox', { name: 'Code editor' });
  await code.waitFor({ state: 'attached' });
  await code.focus();
  await page.keyboard.press('Control+A');
  await page.keyboard.insertText(SHOUT);
  await page.getByRole('button', { name: 'Save' }).click();
  const naming = page.getByRole('dialog', { name: 'Save Logic Brick' });
  await naming.getByRole('textbox', { name: 'Name' }).fill('shout');
  await naming.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/bricks\/shout/);

  await page.goto('/dagboards/_new');
  await page.locator('[data-first-app="offer"]').getByRole('button', { name: 'Not now' }).click();
  await page.locator('[data-tip-set="dagboard-edit"]').getByRole('button', { name: "Don't show tips" }).click();
  const plus = page.locator('[data-tour="dagboard-add-floating"]');
  const menu = page.locator('[data-tour="dagboard-add-menu"]').getByRole('menuitem');
  const editor = page.getByRole('dialog').filter({ has: page.locator('[data-tour="node-editor-save-button"]') });
  const link = async (slot: string, source: string | RegExp) => {
    await editor.locator(`[data-tour="input-slot-connector-${slot}"]`).click();
    await page.getByRole('option', { name: source }).click();
  };
  const save = async () => {
    await editor.locator('[data-tour="node-editor-save-button"]').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  await plus.click();
  await menu.filter({ hasText: 'Input Brick' }).click();
  await page.locator('[data-tour="input-widget-card-text-input"]').click();
  await editor.getByPlaceholder('Label').fill('Words');
  await save();
  await plus.click();
  await menu.filter({ hasText: 'Logic Brick' }).click();
  await page.getByRole('dialog', { name: 'Select Logic Brick' }).getByPlaceholder('Logic Brick ID').fill('shout');
  await page.getByRole('option', { name: /shout/ }).click();
  await link('txt', 'Words');
  await save();
  await plus.click();
  await page.locator('[data-tour="dagboard-add-viz"]').click();
  await page.locator('[data-tour="input-widget-card-text-output"]').click();
  await editor.getByPlaceholder('Label').fill('Shout');
  await link('', /shout/);
  await save();
  await page.getByRole('group', { name: 'Unsaved changes' }).getByRole('button', { name: 'Save' }).click();
  await page.locator('input[data-tour="save-dashboard-name-input"]').fill('Shouting');
  await page.locator('[data-tour="save-dashboard-form-save-button"]').click();
  await expect(page).toHaveURL(/\/dagboards\/Shouting/);
}

/**
 * The backup, with Shouting moved onto the repo's brick: the monoserver, in Node, imports it, adds
 * ada/rates from a fake GitHub whose main branch holds the workspace's brick as `fx/shout.py`, with
 * its metadata, saves the dagboard on that brick, which pins its commit, and exports the workspace
 * again. With `copy`, the dagboard on the repo's brick is a copy by that name, and Shouting stays on
 * the workspace's own. With the export, how that GitHub answers for ada/rates.
 */
export async function pinnedBackup(backup: Uint8Array, { copy }: { copy?: string } = {}): Promise<{ backup: Uint8Array; library: LibraryRepo }> {
  const exported = unzipSync(backup);
  const files = new Map([
    ['pyproject.toml', encoded(pyprojectText('rates'))],
    ['rates/fx/shout.py', exported['workspace/shout.py']!],
    ['.dagboard/bricks/fx/shout.json', exported['.dagboard/bricks/shout.json']!],
  ]);
  const api = `${GIT_HOSTS[0]}/repos/ada/rates`;
  const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
  const fetch = async (url: string): Promise<Response> => {
    const raw = `${GIT_HOSTS[1]}/ada/rates/${COMMIT}/`;
    const bytes = url.startsWith(raw) ? files.get(url.slice(raw.length)) : undefined;
    if (bytes !== undefined) return new Response(bytes.slice(), { headers: { 'content-length': String(bytes.length) } });
    if (url === api) return json({ default_branch: 'main' });
    if (url === `${api}/commits/main` || url === `${api}/commits/${COMMIT}`) return new Response(COMMIT);
    if (url === `${api}/git/trees/${COMMIT}?recursive=1`) {
      return json({ truncated: false, tree: [...files].map(([path, bytes]) => ({ path, type: 'blob', mode: '100644', sha: blobSha(bytes), size: bytes.length })) });
    }
    return new Response('{"message":"Not Found"}', { status: 404 });
  };
  const store = new ObjectStore({ driver: new OverlayDriver(new EmptyDriver()), persist: async () => false });
  const git = new GitSources({ git: { fetch }, hosts: () => ({ hosts: new Map(), close: () => {} }) });
  const router = createRouter({ store, sourceDrivers: [git] });
  const context = { metadata: {}, signal: new AbortController().signal };
  const call = (method: string, body: unknown) => router.unary(method, body, context);
  try {
    await call(IMPORT_BUNDLE, { bundle: backup, conflicts: 'replace' });
    await call(SOURCES_ADD, { kind: 'git', repo: `https://${REPO}` });
    const { object } = (await call('mq.object_store.SimpleObjectStore/GetObject', { objectRef: { bucket: DAGBOARD, ref: { objectId: 'Shouting' } } })) as {
      object: { dag: { nodes: Record<string, { function?: { functionId: string } }> } };
    };
    for (const node of Object.values(object.dag.nodes)) {
      if (node.function?.functionId === '_private/shout') node.function.functionId = `${REPO}/fx.shout`;
    }
    await call('mq.object_store.SimpleObjectStore/PutObject', { bucket: DAGBOARD, objectId: copy ?? 'Shouting', object });
    return { backup: (await call(EXPORT_BUNDLE, {})) as Uint8Array, library: fetch };
  } finally {
    store.close();
  }
}

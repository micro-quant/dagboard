// @vitest-environment jsdom
// Sources from outside on the real backend: a repo on GitHub, which a fake of its REST API
// and raw files serves, opened from a link at /open into its sandbox, trusted, and kept
// with its origin, and the same repo read from Import from a repo or folder, at a tag. A repo added as a
// source shows the samples its index lists on the home, under the app's own, in a row with its
// name, which open as its dagboards do.
import { click, closeApp, eventually, find, giveSourceDrivers, newWorkspace, openApp, typeInto } from './app.tsx';
// The dagboard's page loads with the file's imports, rather than in the first test that opens a
// dagboard, whose time would then hold the page's load too
import '@microquant/app-shell/routes/DagboardRoute.tsx';
import { openLink } from '@microquant/contracts/bundles';
import type { ListSourcesResponse } from '@microquant/contracts/sources';
import { GitSources } from '@microquant/monoserver/sources';
import useOverlayStore from '@microquant/ui-core/core/hooks/useOverlayStore.ts';
import { WORKSPACE_SOURCES_KEY } from '@microquant/ui-core/core/sources/workspace-sources.ts';
import { queryClient } from '@microquant/ui-core/core/utils/queryClient.tsx';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { unzipSync } from 'fflate';
import { createHash } from 'node:crypto';
import { HOME_CHIPS } from '@microquant/samples';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';

// jsdom's page has its own Uint8Array, while TextEncoder, structured clones and MessageChannel give
// Node's, and fflate, which zips bundles, tells a file's bytes from a folder by instanceof. A
// browser has one Uint8Array, so the page gets Node's before the monoserver loads.
vi.hoisted(() => {
  globalThis.Uint8Array = Object.getPrototypeOf(new TextEncoder().encode('')).constructor;
});

const DAGBOARD = settingsAndLayouts as unknown as DagboardJson;
const blobSha = (bytes: Uint8Array) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
const ADA = { host: 'github.com', path: 'ada/dagboards' } as const;
const MAIN = 'c'.repeat(40);
const TAGGED = 'd'.repeat(40);

/** The workspace's repo, as Share via git writes it, with its one dagboard, prices. */
async function authorsRepo(ids = ['prices']): Promise<Map<string, Uint8Array>> {
  const { backend } = await openApp('/');
  for (const id of ids) {
    await backend.dagboardRepository.put({ org: '_root', bucket: '_private', id }, DAGBOARD, { singleValue: { description: 'Prices' } });
  }
  const files = unzipSync(await backend.bundles.exportRepo());
  closeApp();
  newWorkspace();
  return new Map(Object.entries(files).map(([path, bytes]) => [path.slice(path.indexOf('/') + 1), bytes]));
}

/** GitHub, for ada/dagboards, whose main branch and v1 tag hold these files: the URLs the monoserver asks for, in order. */
function serveGithub(files: Map<string, Uint8Array>): string[] {
  const asked: string[] = [];
  const api = 'https://api.github.com/repos/ada/dagboards';
  const commits: Record<string, string> = { main: MAIN, v1: TAGGED };
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url);
    const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
    if (url === api) {
      return json({ default_branch: 'main' });
    }
    if (url.startsWith(`${api}/commits/`)) {
      // A branch or tag, or a commit, as a source pinned to it asks
      const ref = url.slice(`${api}/commits/`.length);
      const commit = commits[ref] ?? (Object.values(commits).includes(ref) ? ref : undefined);
      return commit ? new Response(commit) : new Response('{}', { status: 422 });
    }
    if (url.startsWith(`${api}/git/trees/`)) {
      // Each file with its blob's SHA-1, which the workspace keeps a source's commit by
      return json({ truncated: false, tree: [...files].map(([path, bytes]) => ({ path, type: 'blob', size: bytes.length, sha: blobSha(bytes) })) });
    }
    const raw = /^https:\/\/raw\.githubusercontent\.com\/ada\/dagboards\/[0-9a-f]{40}\/(.+)$/.exec(url);
    const bytes = raw ? files.get(decodeURIComponent(raw[1]!)) : undefined;
    return bytes ? new Response(bytes as Uint8Array<ArrayBuffer>) : new Response('404: Not Found', { status: 404 });
  });
  return asked;
}

describe('a repo on GitHub', () => {
  it('opens from a link in its sandbox, writing nothing to the workspace, and once trusted keeps its origin, the commit read', async () => {
    const asked = serveGithub(await authorsRepo());
    const link = openLink({ source: { kind: 'git', repo: ADA }, dagboard: 'prices' });
    const { router, backend, text } = await openApp(link.slice(link.indexOf('/open')));

    await eventually(() => expect(router.state.location.pathname).toBe('/preview/prices'));
    const banner = await find('[data-testid="sandbox-banner"]');
    expect(banner.textContent).toContain(`prices is from the repo github.com/ada/dagboards at main, commit ${MAIN.slice(0, 7)}.`);
    expect(asked.filter((url) => url.startsWith('https://api.github.com/'))).toHaveLength(3);
    await expect(backend.dagboardRepository.listSummaries('_root')).resolves.toEqual([]);

    await click([...banner.querySelectorAll('button')].find((b) => b.textContent === 'Save a copy…')!);
    await find('.mantine-Modal-title', 'Review and trust github.com/ada/dagboards');
    await click(await find('button', 'Trust and keep'));
    await eventually(() => expect(router.state.location.pathname).toBe('/dagboards/prices'));
    await eventually(() => expect(text()).not.toContain('Reading'));
    await expect(backend.bundles!.source('prices')).resolves.toMatchObject({
      file: 'github.com/ada/dagboards', origin: { kind: 'git', repo: ADA, ref: 'main', commit: MAIN }, changed: [],
    });
  });

  it('is read from Import from a repo or folder at the tag its URL names', async () => {
    serveGithub(await authorsRepo());
    const { router } = await openApp('/');
    await act(async () => useOverlayStore.getState().setActiveOverlay({ type: 'addSource' }));
    await find('.mantine-Modal-title', 'Import from a repo or folder');
    await typeInto(await find<HTMLInputElement>('[data-testid="source-repo"]'), 'https://github.com/ada/dagboards/tree/v1');
    await click(await find('[data-testid="source-open-repo"]'));

    await eventually(() => expect(router.state.location.pathname).toBe('/preview/prices'));
    expect((await find('[data-testid="sandbox-banner"]')).textContent).toContain(`at v1, commit ${TAGGED.slice(0, 7)}`);
  });

  it("says why it can't be read, as GitHub answers, on the link's page", async () => {
    serveGithub(new Map());
    const { text } = await openApp('/open?src=git:github.com/ada/dagboards@nope');
    await eventually(() => expect(text()).toContain("Couldn't open github.com/ada/dagboards at nope"));
    expect(text()).toContain('github.com/ada/dagboards has no branch, tag or commit "nope", or isn\'t a public repo');
  });

  it("says it's empty, on the link's page, when it has no commit yet, which GitHub answers with 409", async () => {
    const api = 'https://api.github.com/repos/ada/dagboards';
    vi.stubGlobal('fetch', async (url: string) =>
      url === api
        ? new Response('{"default_branch":"main"}', { headers: { 'Content-Type': 'application/json' } })
        : new Response('{"message":"Git Repository is empty."}', { status: 409 }));
    const { text } = await openApp('/open?src=git:github.com/ada/dagboards');
    await eventually(() => expect(text()).toContain("Couldn't open github.com/ada/dagboards"));
    expect(text()).toContain('The repo github.com/ada/dagboards is empty: it has no commit yet.');
    expect(text()).not.toContain('has no branch');
  });

  // The router reads each search value as JSON, so the page reads the link as the address has it
  it('opens the dagboard a link names whose title reads as a number, such as 2.0, and not the one titled 2', async () => {
    serveGithub(await authorsRepo(['2', '2.0']));
    const link = openLink({ source: { kind: 'git', repo: ADA }, dagboard: '2.0' });
    const { router } = await openApp(link.slice(link.indexOf('/open')));
    await eventually(() => expect(router.state.location.pathname).toBe('/preview/2.0'));
    expect((await find('[data-testid="sandbox-banner"]')).textContent).toContain('2.0 is from the repo github.com/ada/dagboards');
  });

  it.each(['1e3', '-0', '"Q3"', 'null'])("names the dagboard titled %s on a folder's link, as it's written", async (dagboard) => {
    const link = openLink({ source: { kind: 'folder', folder: 'Shared' }, dagboard });
    const { text } = await openApp(link.slice(link.indexOf('/open')));
    await eventually(() => expect(text()).toContain(`This link opens ${dagboard} from the folder Shared`));
  });

  it("reads an earlier link's ref that reads as a number, such as 1.0, as it's written", async () => {
    serveGithub(new Map());
    const { text } = await openApp('/open?repo=github.com/ada/dagboards&ref=1.0');
    await eventually(() => expect(text()).toContain("Couldn't open github.com/ada/dagboards at 1.0"));
  });
});

describe('a repo added as a source, on the home', () => {
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const rows = () => [...document.querySelectorAll('[data-testid="source-samples"]')];
  // Git sources, whose bricks would run in hosts of their own: the repo's dagboard runs none here
  const gitSources = () => giveSourceDrivers([new GitSources({ hosts: () => ({ hosts: new Map(), close: () => {} }) })]);

  it("shows the samples its dagboards/index.json lists in a row with its name, under the app's, which open read-only, as its dagboards do", async () => {
    const files = await authorsRepo();
    files.set('dagboards/index.json', encode({
      samples: [{ id: 'prices', line: 'Prices, from Ada.', tags: ['sample', 'markets'], credit: 'Made up.', licence: 'None needed.' }, { id: 'gone' }],
    }));
    serveGithub(files);
    gitSources();
    const { backend } = await openApp('/');
    await backend.workspaceSources!.add({ kind: 'git', repo: 'https://github.com/ada/dagboards' });
    closeApp();

    const { router, backend: reopened } = await openApp('/');
    const row = await find('[data-testid="source-samples"]');
    expect(row.getAttribute('aria-label')).toBe('ada/dagboards');
    const name = row.querySelector('h3')!;
    expect(name.textContent).toBe('ada/dagboards');
    expect(name.getAttribute('title')).toContain('github.com/ada/dagboards');
    // Under the app's own samples
    const samples = await find('#welcome-samples, #home-samples');
    expect(samples.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const chips = [...row.querySelectorAll('[data-testid="source-sample"]')];
    expect(chips.map((chip) => [chip.textContent, chip.getAttribute('title')])).toEqual([['prices', 'Prices, from Ada.']]);

    await click(chips[0]!);
    await eventually(() => expect(decodeURIComponent(router.state.location.pathname)).toMatch(/github\.com\/ada\/dagboards.*prices$/));
    await find('[data-testid="read-only-source-banner"]');
    // The source's dagboard, and nothing written to the workspace
    expect((await reopened.dagboardRepository.listSummaries('_root')).map(({ bucket, name }) => [bucket, name])).toEqual([['github.com/ada/dagboards', 'prices']]);
  });

  it("shows only the first few of the samples its index lists, as the app's row does", async () => {
    const ids = Array.from({ length: HOME_CHIPS + 3 }, (_, at) => `sample-${at}`);
    const files = await authorsRepo(ids);
    files.set('dagboards/index.json', encode({ samples: ids.map((id) => ({ id })) }));
    serveGithub(files);
    gitSources();
    const { backend } = await openApp('/');
    await backend.workspaceSources!.add({ kind: 'git', repo: 'https://github.com/ada/dagboards' });
    closeApp();

    await openApp('/');
    const row = await find('[data-testid="source-samples"]');
    expect([...row.querySelectorAll('[data-testid="source-sample"]')].map((chip) => chip.textContent)).toEqual(ids.slice(0, HOME_CHIPS));
  });

  it('shows no row for a repo without an index', async () => {
    serveGithub(await authorsRepo());
    gitSources();
    const { backend } = await openApp('/');
    await backend.workspaceSources!.add({ kind: 'git', repo: 'https://github.com/ada/dagboards' });
    closeApp();

    await openApp('/');
    // Once the page has read the sources, with the repo at its commit
    await eventually(() => expect(queryClient.getQueryData<ListSourcesResponse>(WORKSPACE_SOURCES_KEY)?.sources[1]).toMatchObject({ status: { version: MAIN } }));
    expect(rows()).toEqual([]);
  });
});

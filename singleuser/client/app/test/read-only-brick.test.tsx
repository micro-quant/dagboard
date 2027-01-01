// @vitest-environment jsdom
// A read-only source's brick, a public repo's added as a source, on the real backend: its page opens
// under the read-only banner, with its code locked, no Save, not even while the sources are read,
// a Ctrl+S that saves nothing, and Delete off with its reason, since the backend refuses to change a
// read-only source. Save a copy, in the banner, is the way to change it.
import { forwardRef, useImperativeHandle, type PropsWithChildren } from 'react';
import { fromJson } from '@bufbuild/protobuf';
import { FunctionMetadataSchema } from '@microquant/contracts/shared/faasd';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import type { RuntimeHost } from '@microquant/monoserver/hosts';
import { GitSources } from '@microquant/monoserver/sources';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { unzipSync } from 'fflate';
import { createHash } from 'node:crypto';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { click, closeApp, eventually, find, giveHosts, giveSourceDrivers, newWorkspace, openApp } from './app.tsx';
// The brick's page loads with the file's imports, rather than in the test that opens it, whose
// time would then hold the page's load too
import '@microquant/app-shell/routes/BrickRoute.tsx';

// jsdom's page has its own Uint8Array, while TextEncoder, structured clones and MessageChannel give
// Node's, and fflate, which zips bundles, tells a file's bytes from a folder by instanceof
vi.hoisted(() => {
  globalThis.Uint8Array = Object.getPrototypeOf(new TextEncoder().encode('')).constructor;
});

// Vitest picks the node build of react-resizable-panels, which never lays its panels out, and the
// brick's page fails without their sizes. The stand-ins show every panel.
vi.mock('react-resizable-panels', () => ({
  Panel: forwardRef(function Panel({ children }: PropsWithChildren, ref) {
    useImperativeHandle(ref, () => ({
      collapse: () => undefined,
      expand: () => undefined,
      getId: () => '',
      getSize: () => 50,
      isCollapsed: () => false,
      isExpanded: () => true,
      resize: () => undefined,
    }));
    return <div>{children}</div>;
  }),
  PanelGroup: forwardRef(function PanelGroup({ children }: PropsWithChildren, ref) {
    useImperativeHandle(ref, () => ({ getId: () => '', getLayout: () => [], setLayout: () => undefined }));
    return <div>{children}</div>;
  }),
  PanelResizeHandle: () => null,
}));

vi.mock('../src/monaco.ts', () => ({ monaco: {} }));
vi.mock('@monaco-editor/react', () => ({
  default: ({ value }: { value?: string }) => <pre data-editor="code">{value}</pre>,
  loader: { config: () => undefined },
}));

// jsdom's elements don't scroll, and the brick's page scrolls its console to the end
HTMLElement.prototype.scrollTo = () => undefined;

const DAGBOARD = settingsAndLayouts as unknown as DagboardJson;
const BRICK = "def handle() -> float:\n    '''Made-up price.'''\n    return 42.0\n";
const MAIN = 'c'.repeat(40);
const blobSha = (bytes: Uint8Array) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

// A host that reads the brick's one output, and runs nothing
const HOST: RuntimeHost = {
  workerLimit: 1,
  compute: () => Promise.reject(new Error('no brick runs here')),
  computeTmpFn: () => Promise.reject(new Error('no brick runs here')),
  extractTmpFnMetadata: async () => fromJson(FunctionMetadataSchema, { outputs: [{ dataType: { scalar: 'FLOAT' } }] }),
  validateSyntax: async () => undefined,
};

/** The workspace's repo, as Share via git writes it, with its dagboard, and a brick, workspace/prices.py. */
async function authorsRepo(): Promise<Map<string, Uint8Array>> {
  const { backend } = await openApp('/~');
  await backend.dagboardRepository.put({ org: '_root', bucket: '_private', id: 'prices' }, DAGBOARD, { singleValue: { description: 'Prices' } });
  const files = unzipSync(await backend.bundles.exportRepo());
  closeApp();
  newWorkspace();
  const repo = new Map(Object.entries(files).map(([path, bytes]) => [path.slice(path.indexOf('/') + 1), bytes]));
  repo.set('workspace/prices.py', new TextEncoder().encode(BRICK));
  return repo;
}

/** GitHub, for ada/dagboards, whose main branch holds these files. */
function serveGithub(files: Map<string, Uint8Array>) {
  const api = 'https://api.github.com/repos/ada/dagboards';
  vi.stubGlobal('fetch', async (url: string) => {
    const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
    if (url === api) {
      return json({ default_branch: 'main' });
    }
    if (url.startsWith(`${api}/commits/`)) {
      return new Response(MAIN);
    }
    if (url.startsWith(`${api}/git/trees/`)) {
      return json({ truncated: false, tree: [...files].map(([path, bytes]) => ({ path, type: 'blob', size: bytes.length, sha: blobSha(bytes) })) });
    }
    const raw = /^https:\/\/raw\.githubusercontent\.com\/ada\/dagboards\/[0-9a-f]{40}\/(.+)$/.exec(url);
    const bytes = raw ? files.get(decodeURIComponent(raw[1]!)) : undefined;
    return bytes ? new Response(bytes as Uint8Array<ArrayBuffer>) : new Response('404: Not Found', { status: 404 });
  });
}

const editorCode = () => document.querySelector('pre[data-editor="code"]')?.textContent;

describe("a read-only source's brick page", () => {
  it('has no Save, not even while it loads, saves nothing with Ctrl+S, and offers Delete only off, with its reason', async () => {
    serveGithub(await authorsRepo());
    giveHosts(new Map([['_root.lib/pyodide', HOST]]));
    giveSourceDrivers([new GitSources({ hosts: () => ({ hosts: new Map([['_root.lib/pyodide', HOST]]), close: () => {} }) })]);
    const { backend } = await openApp('/~');
    await backend.workspaceSources!.add({ kind: 'git', repo: 'https://github.com/ada/dagboards' });
    closeApp();

    // Save never shows, even before the sources say the brick's is read-only: it would go again
    // a moment later, and take the keyboard's focus with it
    let saveShown = false;
    const watch = new MutationObserver(() => {
      saveShown ||= document.querySelector('[data-tour="function-save"]') !== null;
    });
    watch.observe(document.body, { childList: true, subtree: true });
    await openApp('/github.com/ada/dagboards/bricks/prices');
    await find('[data-testid="read-only-source-banner"]');
    await eventually(() => expect(editorCode()).toContain('Made-up price'));
    // Run is there, and Save isn't
    await find('button[aria-label="Run"]');
    watch.disconnect();
    expect(saveShown).toBe(false);
    expect(document.querySelector('[data-tour="function-save"]')).toBeNull();

    // Ctrl+S opens no save dialog, and isn't the browser's save either
    const pressed = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true });
    await act(async () => {
      document.body.dispatchEvent(pressed);
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect([...document.querySelectorAll('[role="dialog"]')].some((it) => it.textContent?.includes('Save Logic Brick'))).toBe(false);
    expect(document.querySelector('.mantine-Notification-root')).toBeNull();

    // ⋯'s Delete is off, and says why
    await click(await find('[data-tour="brick-bar-more"]'));
    const remove = await find('[data-tour="brick-more-delete"]');
    expect(remove.hasAttribute('disabled') || remove.getAttribute('data-disabled') === 'true').toBe(true);
    expect((await find('[data-tour="brick-bar-more-menu"]')).textContent).toContain('Logic Brick is read-only');
  });
});

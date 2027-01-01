// @vitest-environment jsdom
// The app's own files only: opening each route, the CSS editor and the dagboard icon
// picker makes no request to another origin and adds no script, image or stylesheet from one, and
// nothing goes into the browser's storage. The AI vendor's calls, with the user's key, and bricks'
// own requests are the only exceptions, and these pages make neither.
import { forwardRef, useEffect, useImperativeHandle, useState, type PropsWithChildren } from 'react';
import { click, eventually, find, openApp } from './app.tsx';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// jsdom can't run Monaco's editor, so the editors are stand-ins that get Monaco from the real
// loader when they mount, as @monaco-editor/react's do: from the app's loadMonaco, or else from a
// script on jsDelivr, which the test would see.
vi.mock('@monaco-editor/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@monaco-editor/react')>();
  function Editor({ language, defaultLanguage }: { language?: string; defaultLanguage?: string }) {
    const [ready, setReady] = useState(false);
    useEffect(() => {
      const loading = actual.loader.init();
      loading.then(
        () => setReady(true),
        () => undefined,
      );
      return () => loading.cancel();
      // like @monaco-editor/react's, it loads Monaco once, on mount
    }, []);
    return <div data-monaco-editor={language ?? defaultLanguage} data-ready={ready || undefined} />;
  }
  return { ...actual, default: Editor, Editor };
});

// Vitest picks the node build of react-resizable-panels, which never lays its panels out, and the
// brick page fails without their sizes. The stand-ins show every panel, as studio's function page
// test has them.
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

const DAGBOARD = settingsAndLayouts as unknown as DagboardJson;

/** What the pages asked for from another origin. */
let elsewhere: string[];
let observer: MutationObserver;

const fromElsewhere = (url: string): boolean => {
  const { protocol, origin } = new URL(url, location.href);
  return (protocol === 'http:' || protocol === 'https:' || protocol === 'ws:' || protocol === 'wss:') && origin !== location.origin;
};
const record = (kind: string, url: string | URL) => {
  if (fromElsewhere(String(url))) elsewhere.push(`${kind} ${String(url)}`);
};

/** The attributes through which an element loads something. */
const LOADING_ATTRIBUTES = ['src', 'href', 'data', 'poster', 'srcset'];

function recordElement(node: Node) {
  if (!(node instanceof Element)) return;
  for (const element of [node, ...node.querySelectorAll('*')]) {
    for (const attribute of LOADING_ATTRIBUTES) {
      const value = element.getAttribute(attribute);
      // A link only loads as a stylesheet, an icon or a preload; an anchor's href is a link to follow
      if (value === null || (attribute === 'href' && element.localName === 'a')) continue;
      record(`<${element.localName} ${attribute}>`, value);
    }
  }
}

beforeEach(() => {
  elsewhere = [];
  // What Monaco's modules read when they load, and the brick page's console scrolls with, which
  // jsdom lacks
  document.queryCommandSupported = () => false;
  Element.prototype.scrollTo = vi.fn();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      record('fetch', url);
      throw new TypeError(`No network in this test: ${url}`);
    }),
  );
  vi.spyOn(XMLHttpRequest.prototype, 'open').mockImplementation(function (_method: string, url: string | URL) {
    record('XMLHttpRequest', url);
  });
  for (const name of ['WebSocket', 'EventSource', 'Worker', 'SharedWorker']) {
    vi.stubGlobal(
      name,
      class {
        constructor(url: string | URL) {
          record(name, url);
        }
      },
    );
  }
  Object.defineProperty(navigator, 'sendBeacon', {
    configurable: true,
    value: (url: string | URL) => {
      record('sendBeacon', url);
      return true;
    },
  });
  observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === 'attributes') recordElement(mutation.target);
      mutation.addedNodes.forEach(recordElement);
    }
  });
  observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: LOADING_ATTRIBUTES });
  recordElement(document.documentElement);
});

afterEach(() => {
  observer.takeRecords().forEach((mutation) => mutation.addedNodes.forEach(recordElement));
  observer.disconnect();
  expect(elsewhere).toEqual([]);
  // Iconify's online build keeps the icons it fetched there
  expect(Object.keys(localStorage).filter((key) => key.includes('iconify'))).toEqual([]);
  expect(Object.keys(sessionStorage).filter((key) => key.includes('iconify'))).toEqual([]);
});

describe("the app's pages ask no other origin for anything", () => {
  it('on each route', async () => {
    const { backend } = await openApp('/~');
    await find('a', 'DIY from scratch');
    await backend.dagboardRepository.put({ org: '_root', bucket: '_private', id: 'prices' }, DAGBOARD, { singleValue: { description: 'Prices' } });

    await openApp('/dagboards');
    await find('.dashboard-card');

    const { text } = await openApp('/dagboards/prices');
    await eventually(() => expect(text()).toContain('Upper case'));

    await openApp('/dagboards/missing');
    await eventually(() => expect(text()).toContain('missing not found'));
    expect(text()).not.toMatch(/_private|_root/);

    await openApp('/nowhere');
    await eventually(() => expect(text()).toMatch(/not found/i));

    // The brick editor, with the app's own Monaco
    await openApp('/bricks/_new');
    await find('[data-monaco-editor="python"][data-ready]', undefined, 60_000);
  }, 120_000);

  it('in the CSS editor', async () => {
    await openApp('/dagboards/_new');
    // A Markdown widget, whose editor has a CSS tab, from the new dagboard's one +
    await click(await find('[data-tour="dagboard-add-floating"]'));
    await click(await find('[data-tour="dagboard-add-viz"]'));
    await click(await find('[data-tour="input-widget-card-markdown"]'));
    await find('[data-tour="node-editor"]');
    await click(await find('button[role="tab"]', 'CSS'));

    await find('[data-monaco-editor="css"][data-ready]', undefined, 60_000);
  }, 120_000);

  it('in the dagboard icon picker', async () => {
    await openApp('/dagboards/_new');
    // Save shows once the dagboard has a change
    await click(await find('[data-tour="dagboard-add-floating"]'));
    await click(await find('[data-tour="dagboard-add-input"]'));
    await click(await find('[data-tour="input-widget-card-text-input"]'));
    await click(await find('[data-tour="node-editor-save-button"]'));
    await click(await find('[data-tour="save-dashboard-button"]'));
    await click(await find('button', 'Change Icon'));

    // It searches Tabler for "dashboard", and draws what it finds
    await find('.mantine-ScrollArea-root .mantine-Card-root svg', undefined, 30_000);
  }, 120_000);
});

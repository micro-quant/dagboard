// @vitest-environment jsdom
// Replace brick…: the picker's groups, then the mapping of the node's inputs and outputs,
// with what each keeps or loses, edited rows, none, Also replace in the other nodes, and the
// out-of-sync fix's mapping with no picker; with sources side by side, no copy of a brick
// into the dagboard's source; and the edition's run-only bricks. jsdom provides the browser globals that React and
// Mantine read.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import type { FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import type {
  FunctionNode,
  NodeType,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import type { Source } from '@microquant/contracts/sources';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import type { Wiring } from '@microquant/model/dashboards/utils/slot-mapping';
import { QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendProvider } from '../../../../core/backend/BackendProvider.tsx';
import {
  fakeBackend,
  type FakePorts,
} from '../../../../core/backend/fake-backend.ts';
import {
  ShellSlotsProvider,
  type RunOnlyBricks,
  type ShellSlots,
} from '../../../../core/layouts/main-layout/ShellSlots.tsx';
import type { Scope } from '../../../../core/tenant/scope.ts';
import { TenantProvider } from '../../../../core/tenant/TenantProvider.tsx';
import { queryClient } from '../../../../core/utils/queryClient.tsx';
import { functionNodeOf } from '../function/Selection.tsx';
import {
  ReplaceBrickDialog,
  type ReplaceBrickDialogProps,
} from './ReplaceBrickDialog.tsx';

vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon({ icon }: { icon: string }, _ref) {
    return <svg data-iconify={icon} />;
  }),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const SCOPE: Scope = {
  org: 'local',
  rootOrg: 'local',
  privateBucket: 'mine',
  links: {
    home: () => '/',
    dashboards: () => '/dashboards',
    dashboard: (_org, bucket, id) => `/dashboards/${bucket}/${id}`,
    storedDashboard: (_org, bucket, id) => `/dashboards/${bucket}/${id}`,
    function: (fnInfo) => `/functions/${fnInfo.bucket}/${fnInfo.name}`,
    pagePath: (pathname) => pathname,
  },
};

const FLOATS = { series: { container: 'SERIES', values: 'FLOAT' } } as const;
const brick = (inputs: Record<string, object>): FunctionMetadataJson =>
  ({
    doc: '',
    inputs: Object.entries(inputs).map(([name, dataType]) => ({
      name,
      spec: { dataType },
    })),
    outputs: [{ name: '', dataType: FLOATS }],
  }) as FunctionMetadataJson;

const FIT = brick({ prices: FLOATS, window: { scalar: 'INT' } });
const NEXT = brick({ series: FLOATS, window: { scalar: 'INT' } });
const ITEMS: Record<string, FunctionMetadataJson> = {
  'local.lib/examples/stats.fit': FIT,
  'local.lib/next/stats.fit': NEXT,
  'mine/stats.fit': FIT,
  'mine/feed': brick({}),
};
const CODE: Record<string, string> = {
  'local.lib/examples/stats.fit': 'def fit(prices, window):\n    return prices',
  'local.lib/next/stats.fit':
    'def fit(series, window):\n    return series',
};

// The feed (1) feeds stats.fit's prices (2), whose window has a test value and whose output, with
// the alias `fitted`, feeds another stats.fit (4), which feeds nothing
const fit = (): FunctionNode => {
  const node = functionNodeOf('local.lib/examples/stats.fit', FIT);
  return {
    ...node,
    inputs: [
      node.inputs[0]!,
      { ...node.inputs[1]!, fixtureValue: 20 } as NamedVariable,
    ],
  };
};
const WIRING: Wiring = {
  nodesById: {
    1: functionNodeOf('mine/feed', ITEMS['mine/feed']!),
    2: fit(),
    4: fit(),
  } as Record<number, NodeType>,
  edges: [
    {
      sourceNodeId: 1,
      sourceVariableName: '',
      targetNodeId: 2,
      targetVariableName: 'prices',
    },
    {
      sourceNodeId: 2,
      sourceVariableName: '',
      targetNodeId: 4,
      targetVariableName: 'prices',
    },
  ],
  nodeAliases: { fitted: { nodeId: 2, slotKey: '' } },
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  globalThis.ResizeObserver = vi.fn(
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  ) as unknown as typeof ResizeObserver;
  window.matchMedia = vi.fn((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  Element.prototype.scrollIntoView = vi.fn();
  queryClient.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  }
}

async function click(element: Element | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => (element as HTMLElement).click());
  await settle();
}

const text = () => container.textContent ?? '';
const options = () => [
  ...document.querySelectorAll<HTMLElement>("[role='option']"),
];
const option = (label: string) =>
  options().find((o) => o.textContent?.startsWith(label));
const row = (side: 'inputs' | 'outputs', name: string) =>
  container.querySelector<HTMLElement>(
    `[data-testid='replace-row-${side}-${name}']`
  )!;
const button = (label: string) =>
  [...container.querySelectorAll('button')].find(
    (b) => b.textContent === label
  );

async function render(
  props: Partial<ReplaceBrickDialogProps> = {},
  ports: FakePorts = {},
  items: () => Record<string, FunctionMetadataJson> = () => ITEMS,
  slots: ShellSlots = {}
) {
  const onReplace = vi.fn();
  const backend = fakeBackend({
    functionCatalog: {
      list: async () => ({ items: items() }),
      get: async (id: string) =>
        items()[id] ? { code: CODE[id] ?? '', metadata: items()[id] } : null,
    },
    ...ports,
  });
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <TenantProvider scope={SCOPE}>
              <BackendProvider backend={backend}>
                <ShellSlotsProvider slots={slots}>
                  <ReplaceBrickDialog
                    nodeId={2}
                    wiring={WIRING}
                    onReplace={onReplace}
                    onCancel={vi.fn()}
                    {...props}
                  />
                </ShellSlotsProvider>
              </BackendProvider>
            </TenantProvider>
          </MantineEmotionProvider>
        </MantineProvider>
      </QueryClientProvider>
    );
  });
  await settle();
  return onReplace;
}

// Picks `label` in the picker
async function pick(label: string) {
  await click(container.querySelector("input[placeholder='Pick a brick']"));
  await click(option(label));
}

describe('Replace brick…', () => {
  it("groups the brick's other versions, the user's own copy and every other brick, with how many slots map", async () => {
    await render();
    await click(container.querySelector("input[placeholder='Pick a brick']"));
    const groups = [
      ...document.querySelectorAll('.mantine-Select-groupLabel'),
    ].map((group) => group.textContent);
    expect(groups).toEqual([
      'Other versions',
      'Your own copy',
      'Every other brick',
    ]);
    expect(options().map((o) => o.textContent)).toEqual([
      'local/lib/next/stats.fit · 3 of 3 slots map',
      'mine/stats.fit · 3 of 3 slots map',
      'mine/feed · 1 of 3 slots map',
    ]);
  });

  it('maps each slot by name, then by the only one of its type, and says what each keeps', async () => {
    const onReplace = await render();
    await pick('local/lib/next/stats.fit');
    expect(text()).toContain('with local/lib/next/stats.fit');
    expect(row('inputs', 'prices').querySelector('input')!.value).toContain(
      'series'
    );
    expect(row('inputs', 'prices').textContent).toContain(
      'Keeps its wire from mine/feed'
    );
    expect(row('inputs', 'window').textContent).toContain(
      'Keeps its test value'
    );
    expect(row('outputs', '').textContent).toContain(
      'Keeps its wire to local/lib/examples/stats.fit, alias fitted'
    );

    await click(button('Replace'));
    expect(onReplace).toHaveBeenCalledWith(
      [2],
      expect.objectContaining({
        functionId: 'local.lib/next/stats.fit',
      }),
      {
        inputs: { prices: 'series', window: 'window' },
        outputs: { '': '' },
      }
    );
  });

  it('maps a row to none, which loses its wire, and lists the inputs left with nothing to feed them', async () => {
    const onReplace = await render();
    await pick('local/lib/next/stats.fit');
    expect(container.querySelector("[data-testid='replace-unfed']")).toBeNull();

    await click(row('inputs', 'prices').querySelector('input'));
    await click(option('none'));
    expect(row('inputs', 'prices').textContent).toContain(
      'Loses its wire from mine/feed'
    );
    expect(
      container.querySelector("[data-testid='replace-unfed']")!.textContent
    ).toContain('series');

    await click(button('Replace'));
    expect(onReplace.mock.calls[0]![2]).toEqual({
      inputs: { prices: null, window: 'window' },
      outputs: { '': '' },
    });
  });

  it('replaces in the other nodes that use the same brick too, when asked', async () => {
    const onReplace = await render();
    await pick('mine/stats.fit');
    const also = [...container.querySelectorAll('label')].find((label) =>
      label.textContent?.startsWith('Also replace in the other node')
    );
    await click(also);
    await click(button('Replace'));
    expect(onReplace.mock.calls[0]![0]).toEqual([2, 4]);
    expect(onReplace.mock.calls[0]![1]).toMatchObject({
      functionId: 'mine/stats.fit',
    });
  });

  it("shows the two bricks' code line by line, and goes back to the picker", async () => {
    await render();
    await pick('local/lib/next/stats.fit');
    await click(button('View changes'));
    const diff = container.querySelector<HTMLElement>(
      "[data-testid='replace-diff']"
    )!;
    // Long lines wrap, so a change at a line's end is in view
    expect(diff.style.whiteSpace).toBe('pre-wrap');
    expect(diff.textContent).toBe(
      [
        '- def fit(prices, window):',
        '-     return prices',
        '+ def fit(series, window):',
        '+     return series',
      ].join('\n')
    );
    await click(button('Back'));
    expect(
      container.querySelector("input[placeholder='Pick a brick']")
    ).not.toBeNull();
  });

  it("maps onto the brick's changed slots with no picker, for the out-of-sync fix", async () => {
    const synced = functionNodeOf('local.lib/examples/stats.fit', NEXT);
    const onReplace = await render({ synced });
    expect(
      container.querySelector("input[placeholder='Pick a brick']")
    ).toBeNull();
    expect(text()).toContain('inputs or outputs changed');
    expect(button('View changes')).toBeUndefined();
    await click(button('Apply'));
    expect(onReplace).toHaveBeenCalledWith([2], synced, {
      inputs: { prices: 'series', window: 'window' },
      outputs: { '': '' },
    });
  });
});

// The workspace, which the dagboard is in, and the Rates folder
const source = (namespace: string, title: string) =>
  ({
    namespace,
    kind: 'folder',
    title,
    access: 'read-write',
    library: namespace,
    published: false,
    status: { writable: true },
  }) as Source;
const SOURCES = [source('workspace', 'Workspace'), source('rates', 'Rates')];
const SOURCE_PORTS = {
  workspaceSources: { list: async () => ({ sources: SOURCES, kinds: [] }) },
} as FakePorts;

describe('Replace brick… with sources side by side', () => {
  it("offers no copy of the brick into the dagboard's source, and lists a brick of the same path with every other brick", async () => {
    await render({ bucket: 'mine' }, SOURCE_PORTS);
    expect(text()).not.toContain('has no copy');
    expect(container.querySelector("[data-testid='replace-copy']")).toBeNull();
    expect(
      [...container.querySelectorAll('button')].some((b) =>
        b.textContent?.startsWith('Copy into')
      )
    ).toBe(false);

    await click(container.querySelector("input[placeholder='Pick a brick']"));
    const groups = [
      ...document.querySelectorAll('.mantine-Select-groupLabel'),
    ].map((group) => group.textContent);
    expect(groups).toEqual(['Other versions', 'Every other brick']);
    expect(options().map((o) => o.textContent)).toEqual([
      'local/lib/next/stats.fit · 3 of 3 slots map',
      'mine/stats.fit · 3 of 3 slots map',
      'mine/feed · 1 of 3 slots map',
    ]);
  });
});

// The edition's run-only bricks: those of the bucket `lent`, whose code the backend doesn't give
const RUN_ONLY: RunOnlyBricks = {
  list: async () => ({ items: { 'local.lent/stats.fit': NEXT } }),
  isRunOnly: (id) => id.startsWith('local.lent/'),
  noCopy: () => 'No copy: it runs here, and its code stays with its owner',
  noChanges: (id) => `No code to compare: ${id} runs here, and its code stays with its owner.`,
};

describe('Replace brick… with run-only bricks', () => {
  it("offers the run-only bricks the edition lists, not the listing's others, and says in View changes why there's no code", async () => {
    const listed: Record<string, FunctionMetadataJson> = {
      ...ITEMS,
      'local.lent/unlisted/stats.fit': FIT,
    };
    // The backend gives a run-only brick's metadata, and none of its code
    const functionCatalog = {
      list: async () => ({ items: listed }),
      get: async (id: string) =>
        id === 'local.lent/stats.fit'
          ? { code: '', metadata: NEXT }
          : { code: CODE[id] ?? '', metadata: listed[id]! },
    };
    await render({}, { functionCatalog }, () => listed, {
      runOnlyBricks: RUN_ONLY,
    });
    await click(container.querySelector("input[placeholder='Pick a brick']"));
    expect(options().map((o) => o.textContent)).toEqual([
      'local/lib/next/stats.fit · 3 of 3 slots map',
      'mine/stats.fit · 3 of 3 slots map',
      'local/lent/stats.fit · 3 of 3 slots map',
      'mine/feed · 1 of 3 slots map',
    ]);
    await click(option('local/lent/stats.fit'));
    await click(button('View changes'));
    expect(text()).toContain(
      'No code to compare: local.lent/stats.fit runs here, and its code stays with its owner.'
    );
  });
});

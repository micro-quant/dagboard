// @vitest-environment jsdom
// Replace brick… on a git library's brick, over a fake library, rates, tagged v1.2.0,
// v1.3.0 and v2.0.0, whose main branch has an unreleased head: Other versions offers its library's,
// a version is reviewed and trusted before a node moves to it, a minor tag that changes an API is
// flagged and goes through the mapping step, and the library's three nodes align on one version
// or all move to another, reviewed from each version they're at, or only those at this one's.
// And the library's moves as the libraries banner opens them, and its update to one version.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import type { FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import type {
  GitVersionReview,
  GitVersions,
  ReviewGitVersionRequest,
} from '@microquant/contracts/sources';
import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import type { Wiring } from '@microquant/model/dashboards/utils/slot-mapping';
import { QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendProvider } from '../../../../core/backend/BackendProvider.tsx';
import { fakeBackend } from '../../../../core/backend/fake-backend.ts';
import useLayoutStore from '../../../../core/hooks/useLayoutStore.ts';
import type { Scope } from '../../../../core/tenant/scope.ts';
import { TenantProvider } from '../../../../core/tenant/TenantProvider.tsx';
import { queryClient } from '../../../../core/utils/queryClient.tsx';
import { functionNodeOf } from '../function/Selection.tsx';
import {
  LibraryVersionsDialog,
  ReplaceBrickDialog,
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

const REPO = 'github.com/acme/rates';
const V120 = '1'.repeat(40);
const V130 = '2'.repeat(40);
const V200 = '3'.repeat(40);
const HEAD = '4'.repeat(40);
const VERSIONS: GitVersions = {
  repo: REPO,
  tags: [
    { name: 'v2.0.0', commit: V200 },
    { name: 'v1.3.0', commit: V130 },
    { name: 'v1.2.0', commit: V120 },
  ],
  head: { branch: 'main', commit: HEAD },
};

const FLOAT = { scalar: 'FLOAT' } as const;
const brick = (...inputs: string[]): FunctionMetadataJson =>
  ({
    doc: '',
    inputs: inputs.map((name) => ({ name, spec: { dataType: FLOAT } })),
    outputs: [{ name: '', dataType: FLOAT }],
  }) as FunctionMetadataJson;
const at = (commit: string, path: string) => `${REPO}@${commit}/${path}`;

// fx.convert at v1.2.0 (2) and at v1.3.0 (3), fed by feed (1), and fx.invert at v1.2.0 (4)
const WIRING: Wiring = {
  nodesById: {
    1: functionNodeOf('mine/feed', brick()),
    2: functionNodeOf(at(V120, 'fx.convert'), brick('x', 'rate')),
    3: functionNodeOf(at(V130, 'fx.convert'), brick('x', 'rate')),
    4: functionNodeOf(at(V120, 'fx.invert'), brick('x')),
  } as Record<number, NodeType>,
  edges: [
    {
      sourceNodeId: 1,
      sourceVariableName: '',
      targetNodeId: 2,
      targetVariableName: 'x',
    },
  ],
  nodeAliases: {},
};

// The user's change to fx.convert at v1.2.0, which only the workspace has
const MINE = '5'.repeat(40);

// What the repo keeps of each brick at each version: v1.3.0 drops fx.convert's rate, and v2.0.0 renames it
const KEPT: Record<string, Record<string, FunctionMetadataJson | undefined>> = {
  [V120]: { 'fx.convert': brick('x', 'rate'), 'fx.invert': brick('x') },
  [V130]: { 'fx.convert': brick('x', 'rate'), 'fx.invert': brick('x') },
  [V200]: { 'fx.convert': brick('x', 'fx_rate'), 'fx.invert': brick('x') },
  [HEAD]: { 'fx.convert': brick('x', 'rate') },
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
  useLayoutStore.getState().setDashboardEditMode('layout');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
  useLayoutStore.getState().setDashboardEditMode(undefined);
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

const text = () => document.body.textContent ?? '';
// The options of the list the picker with this placeholder opens
const options = (placeholder = 'Pick a brick') => {
  const list = document
    .querySelector(`input[placeholder='${placeholder}']`)
    ?.getAttribute('aria-controls');
  return [
    ...document.querySelectorAll<HTMLElement>(
      list ? `[id='${list}'] [role='option']` : "[role='option']"
    ),
  ];
};
const option = (label: string, placeholder?: string) =>
  options(placeholder).find((o) => o.textContent?.startsWith(label));
const button = (label: string) =>
  [...document.querySelectorAll('button')].find((b) =>
    b.textContent?.startsWith(label)
  );

async function render(
  nodeId: number,
  kept: typeof KEPT = KEPT,
  gitVersions: () => Promise<GitVersions> = async () => VERSIONS,
  wiring: Wiring = WIRING,
  // The library's moves as the banner opens them, rather than Replace brick… on the node
  library?: Pick<
    Parameters<typeof LibraryVersionsDialog>[0],
    'align' | 'update' | 'onMoved'
  >
) {
  const onReplace = vi.fn();
  const reviewGitVersion = vi.fn(
    async ({
      repo,
      from,
      to,
      bricks,
    }: ReviewGitVersionRequest): Promise<GitVersionReview> => ({
      repo,
      from,
      to,
      commits: ['Rates, faster'],
      files: [
        {
          path: 'rates/fx/convert.py',
          change: 'changed',
          diff: '--- a/rates/fx/convert.py\n+++ b/rates/fx/convert.py\n',
          text: 'def handle(x, rate):\n    return x * rate\n',
        },
      ],
      skipped: [],
      bricks: bricks.map((path) => ({
        path,
        present: path in kept[to]!,
        ...(kept[from]?.[path] && { before: kept[from][path] }),
        ...(kept[to]?.[path] && { after: kept[to][path] }),
      })),
      // From the user's change, which the version leaves out
      ...(from === MINE && {
        local: {
          base: V120,
          files: [
            {
              path: 'rates/fx/convert.py',
              change: 'changed' as const,
              diff: '-    return x * rate\n+    return x * rate * 2\n',
            },
          ],
        },
      }),
    })
  );
  const trustGitVersion = vi.fn(async () => {});
  const get = vi.fn(async (id: string) => {
    const [, commit, path] = /@([0-9a-f]+)\/(.+)$/.exec(id) ?? [];
    const metadata = commit && path ? KEPT[commit]?.[path] : undefined;
    return metadata ? { code: '', metadata } : null;
  });
  const backend = fakeBackend({
    functionCatalog: { list: async () => ({ items: {} }), get },
    workspaceSources: {
      gitVersions: vi.fn(gitVersions),
      reviewGitVersion,
      trustGitVersion,
    },
  });
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <TenantProvider scope={SCOPE}>
              <BackendProvider backend={backend}>
                {library ? (
                  <LibraryVersionsDialog
                    repo={REPO}
                    wiring={wiring}
                    {...library}
                    onReplace={onReplace}
                    onCancel={vi.fn()}
                  />
                ) : (
                  <ReplaceBrickDialog
                    nodeId={nodeId}
                    wiring={wiring}
                    onReplace={onReplace}
                    onCancel={vi.fn()}
                  />
                )}
              </BackendProvider>
            </TenantProvider>
          </MantineEmotionProvider>
        </MantineProvider>
      </QueryClientProvider>
    );
  });
  await settle();
  return { onReplace, reviewGitVersion, trustGitVersion, get };
}

async function pick(label: string) {
  await click(document.querySelector("input[placeholder='Pick a brick']"));
  await click(option(label));
}

const replaced = (onReplace: ReturnType<typeof vi.fn>) =>
  onReplace.mock.calls.map(([nodeIds, node]) => [nodeIds, node.functionId]);

describe("Replace brick… on a git library's brick", () => {
  it("offers its library's versions as its other versions", async () => {
    await render(2);
    await click(document.querySelector("input[placeholder='Pick a brick']"));
    expect(options().map((o) => o.textContent)).toEqual([
      'v1.3.0, the newest v1',
      'v2.0.0, the next major version, which may change its inputs and outputs',
      'main at 4444444, not released yet',
    ]);
  });

  it('says quietly when the versions can’t be checked', async () => {
    await render(2, KEPT, async () => {
      throw new Error(
        'github.com has had all the requests it takes from this computer without an account for now.'
      );
    });
    await click(document.querySelector("input[placeholder='Pick a brick']"));
    expect(options().map((o) => o.textContent)).toEqual([
      "Its library's versions can't be checked now: github.com has had all the requests it takes from this computer without an account for now.",
    ]);
  });

  it('upgrades within its major after the review, and moves the node as it is', async () => {
    const { onReplace, reviewGitVersion, trustGitVersion } = await render(2);
    await pick('v1.3.0');
    expect(reviewGitVersion).toHaveBeenCalledWith({
      repo: REPO,
      from: V120,
      to: V130,
      bricks: ['fx.convert'],
    });
    expect(text()).toContain(`Review and trust ${REPO} at v1.3.0`);
    expect(text()).toContain('fx.convert keeps its inputs and outputs.');
    expect(onReplace).not.toHaveBeenCalled();
    await click(button('Trust and move to v1.3.0'));
    expect(trustGitVersion).toHaveBeenCalledWith({
      repo: REPO,
      commit: V130,
      tag: 'v1.3.0',
    });
    expect(replaced(onReplace)).toEqual([[[2], at(V130, 'fx.convert')]]);
  });

  it('flags a minor tag that changes an API, and maps the node', async () => {
    const changed = {
      ...KEPT,
      [V130]: { ...KEPT[V130], 'fx.convert': brick('x') },
    };
    const { onReplace } = await render(2, changed);
    await pick('v1.3.0');
    expect(text()).toContain('v1.3.0 changes an API it may not');
    expect(text()).toContain(
      'v1.3.0 is a minor or patch version, but it removes the input rate of fx.convert'
    );
    await click(button('Trust and move to v1.3.0'));
    // The mapping step, with the flag
    expect(
      document.querySelector("[data-testid='version-api']")?.textContent
    ).toContain('v1.3.0 is a minor or patch version');
    expect(
      document.querySelector("[data-testid='replace-row-inputs-rate']")
    ).toBeTruthy();
    expect(onReplace).not.toHaveBeenCalled();
    await click(button('Replace'));
    expect(replaced(onReplace)).toEqual([[[2], at(V130, 'fx.convert')]]);
    expect(onReplace.mock.calls[0]![2]).toEqual({
      inputs: { x: 'x', rate: null },
      outputs: { '': '' },
    });
  });

  it("checks a brick whose metadata the repo doesn't keep once it's trusted", async () => {
    // The head has fx.convert, and keeps no metadata for it
    const { onReplace, get } = await render(2, {
      ...KEPT,
      [HEAD]: { 'fx.convert': undefined },
    });
    await pick('main at 4444444');
    expect(text()).toContain(
      "The repo keeps no inputs and outputs for fx.convert at 4444444, so they're checked once you trust it."
    );
    await click(button('Trust and move to 4444444'));
    expect(get).toHaveBeenCalledWith(at(HEAD, 'fx.convert'));
    expect(replaced(onReplace)).toEqual([[[2], at(HEAD, 'fx.convert')]]);
  });

  it("aligns the library's three nodes on this one's version, with no review", async () => {
    const { onReplace, reviewGitVersion } = await render(3);
    expect(
      document.querySelector("[data-testid='library-moves']")?.textContent
    ).toContain(
      `The dagboard has 3 Logic Bricks of ${REPO}, at v1.2.0 and v1.3.0.`
    );
    await click(button('Align them all on v1.3.0'));
    expect(reviewGitVersion).not.toHaveBeenCalled();
    expect(replaced(onReplace)).toEqual([
      [[2], at(V130, 'fx.convert')],
      [[4], at(V130, 'fx.invert')],
    ]);
  });

  it('fits the long versions of "Move them all to" in a list wider than its input', async () => {
    await render(2);
    await click(document.querySelector("input[placeholder='Pick a version']"));
    const list = option('v2.0.0', 'Pick a version')!.closest(
      '.mantine-Select-dropdown'
    ) as HTMLElement;
    // As wide as its longest option, up to 480px, from the input's left edge
    expect(getComputedStyle(list).width).toBe('max-content');
    expect(getComputedStyle(list).maxWidth).toBe('min(480px, 90vw)');
    expect(list.dataset.position).toBe('bottom-start');
  });

  it('moves all three to the next major, reviewed from each version, mapping the brick whose API it changes', async () => {
    const { onReplace, reviewGitVersion } = await render(2);
    expect(
      document.querySelector("[data-testid='library-versions-in-use']")
        ?.textContent
    ).toBe('v1.3.0: fx.convertv1.2.0: fx.convert and fx.invert');
    expect(
      document.querySelector<HTMLInputElement>(
        "[data-testid='library-move-others']"
      )?.checked
    ).toBe(true);
    await click(document.querySelector("input[placeholder='Pick a version']"));
    await click(option('v2.0.0', 'Pick a version'));
    expect(reviewGitVersion).toHaveBeenCalledWith({
      repo: REPO,
      from: V120,
      to: V200,
      bricks: ['fx.convert', 'fx.invert'],
    });
    expect(reviewGitVersion).toHaveBeenCalledWith({
      repo: REPO,
      from: V130,
      to: V200,
      bricks: ['fx.convert'],
    });
    expect(text()).toContain(
      "v2.0.0 adds the input fx_rate, removes the input rate of fx.convert: you'll say where its slots go."
    );
    expect(text()).toContain(
      `What changed in ${REPO} from v1.2.0 to v2.0.0 (1 of 2, fx.convert and fx.invert are at v1.2.0).`
    );
    await click(button('Next: what changed from v1.3.0'));
    expect(text()).toContain(
      `What changed in ${REPO} from v1.3.0 to v2.0.0 (2 of 2, fx.convert is at v1.3.0).`
    );
    await click(button('Trust and move to v2.0.0'));
    // fx.convert's two nodes map together, with no choice of nodes
    expect(text()).not.toContain('Also replace in the other');
    await click(button('Replace'));
    expect(replaced(onReplace)).toEqual([
      [[2, 3], at(V200, 'fx.convert')],
      [[4], at(V200, 'fx.invert')],
    ]);
  });
});

describe("Replace brick… on the user's change to a git brick", () => {
  const LOCAL: GitVersions = {
    ...VERSIONS,
    local: [MINE],
    bases: { [MINE]: V120 },
  };
  // The change at node 5, besides the library's three nodes
  const wiring: Wiring = {
    ...WIRING,
    nodesById: {
      ...WIRING.nodesById,
      5: functionNodeOf(at(MINE, 'fx.convert'), brick('x', 'rate')),
    },
  };

  it('offers the versions of its base, each without the change', async () => {
    await render(5, KEPT, async () => LOCAL, wiring);
    expect(document.querySelector("[data-testid='library-moves']")).toBeNull();
    await click(document.querySelector("input[placeholder='Pick a brick']"));
    expect(options().map((o) => o.textContent)).toEqual([
      'v1.2.0, the version your change starts on, without it',
      'v1.3.0, the newest v1',
      'v2.0.0, the next major version, which may change its inputs and outputs',
      'main at 4444444, not released yet',
      'It runs a change of your own, which another version leaves out: its review shows the change, to make again by hand',
    ]);
  });

  it('shows the change the version leaves out in its review, and merges none of it', async () => {
    const { onReplace, reviewGitVersion } = await render(
      5,
      KEPT,
      async () => LOCAL,
      wiring
    );
    await pick('v1.3.0');
    expect(reviewGitVersion).toHaveBeenCalledWith({
      repo: REPO,
      from: MINE,
      to: V130,
      bricks: ['fx.convert'],
    });
    expect(text()).toContain(
      `What changed in ${REPO} from v1.2.0, which your change starts on, to v1.3.0.`
    );
    const mine = document.querySelector(
      "[data-testid='version-local-changes']"
    );
    expect(mine?.textContent).toContain('Your change, which v1.3.0 leaves out');
    expect(mine?.textContent).toContain('+    return x * rate * 2');
    await click(button('Trust and move to v1.3.0'));
    // Only the node at the change moves
    expect(replaced(onReplace)).toEqual([[[5], at(V130, 'fx.convert')]]);
  });

  it('has no other versions without its base', async () => {
    await render(5, KEPT, async () => ({ ...VERSIONS, local: [MINE] }), wiring);
    await click(document.querySelector("input[placeholder='Pick a brick']"));
    expect(options().map((o) => o.textContent)).toEqual([
      'It runs a change of your own, so it has no other versions here',
    ]);
  });

  it("moves only the bricks at this one's version once the box is unticked", async () => {
    const { onReplace, reviewGitVersion } = await render(2);
    await click(document.querySelector("[data-testid='library-move-others']"));
    await click(document.querySelector("input[placeholder='Pick a version']"));
    await click(option('v2.0.0', 'Pick a version'));
    expect(reviewGitVersion).toHaveBeenCalledTimes(1);
    expect(reviewGitVersion).toHaveBeenCalledWith({
      repo: REPO,
      from: V120,
      to: V200,
      bricks: ['fx.convert', 'fx.invert'],
    });
    await click(button('Trust and move to v2.0.0'));
    await click(button('Replace'));
    // fx.convert at v1.3.0 (3) stays
    expect(replaced(onReplace)).toEqual([
      [[2], at(V200, 'fx.convert')],
      [[4], at(V200, 'fx.invert')],
    ]);
  });
});

describe("a git library's moves from the libraries banner", () => {
  it('aligns every node on a version in use, with no review', async () => {
    const { onReplace, reviewGitVersion, trustGitVersion } = await render(
      2,
      KEPT,
      undefined,
      WIRING,
      { align: V130 }
    );
    expect(reviewGitVersion).not.toHaveBeenCalled();
    expect(trustGitVersion).not.toHaveBeenCalled();
    expect(replaced(onReplace)).toEqual([
      [[2], at(V130, 'fx.convert')],
      [[4], at(V130, 'fx.invert')],
    ]);
  });

  it('maps a brick whose API the version in use changes', async () => {
    // fx.convert at v1.2.0 has an input spread, which v1.3.0's hasn't
    const wiring = {
      ...WIRING,
      nodesById: {
        ...WIRING.nodesById,
        2: functionNodeOf(at(V120, 'fx.convert'), brick('x', 'rate', 'spread')),
      },
    };
    const { onReplace, reviewGitVersion } = await render(
      2,
      KEPT,
      undefined,
      wiring,
      { align: V130 }
    );
    expect(reviewGitVersion).not.toHaveBeenCalled();
    expect(text()).toContain(
      "v1.3.0 is a minor or patch version, but it removes the input spread of fx.convert, which only a major version may: you'll say where its slots go."
    );
    await click(button('Replace'));
    expect(replaced(onReplace)).toEqual([
      [[2], at(V130, 'fx.convert')],
      [[4], at(V130, 'fx.invert')],
    ]);
  });

  it("maps each of a brick's nodes by its own slots, where its versions' differ", async () => {
    // fx.convert at v1.2.0 (2) without rate, and at the head (3) with rate, wired from feed (1)
    const wiring: Wiring = {
      nodesById: {
        ...WIRING.nodesById,
        2: functionNodeOf(at(V120, 'fx.convert'), brick('x')),
        3: functionNodeOf(at(HEAD, 'fx.convert'), brick('x', 'rate')),
        4: functionNodeOf(at(V130, 'fx.invert'), brick('x')),
      },
      edges: [
        {
          sourceNodeId: 1,
          sourceVariableName: '',
          targetNodeId: 3,
          targetVariableName: 'rate',
        },
      ],
      nodeAliases: {},
    };
    const { onReplace } = await render(2, KEPT, undefined, wiring, {
      align: V130,
    });
    // Only the node without rate goes through the mapping step
    expect(text()).toContain(
      'v1.3.0 is a minor or patch version, but it adds the input rate of fx.convert at v1.2.0,'
    );
    await click(button('Replace'));
    expect(replaced(onReplace)).toEqual([
      [[2], at(V130, 'fx.convert')],
      [[3], at(V130, 'fx.convert')],
    ]);
    // The head's node keeps its rate, and its wire
    expect(onReplace.mock.calls[1]![2]).toEqual({
      inputs: { x: 'x', rate: 'rate' },
      outputs: { '': '' },
    });
  });

  it("leaves out a node at the user's own change", async () => {
    const wiring = {
      ...WIRING,
      nodesById: {
        ...WIRING.nodesById,
        5: functionNodeOf(at(MINE, 'fx.invert'), brick('x')),
      },
    };
    const { onReplace } = await render(
      2,
      KEPT,
      async () => ({ ...VERSIONS, local: [MINE], bases: { [MINE]: V120 } }),
      wiring,
      { align: V130 }
    );
    expect(replaced(onReplace)).toEqual([
      [[2], at(V130, 'fx.convert')],
      [[4], at(V130, 'fx.invert')],
    ]);
  });

  it('updates every node to a newer version once it is reviewed and trusted, mapping a brick whose API it changes, then says it moved', async () => {
    const onMoved = vi.fn(() => {
      // Each replace is made by then
      expect(onReplace).toHaveBeenCalledTimes(2);
    });
    const { onReplace, reviewGitVersion, trustGitVersion } = await render(
      2,
      KEPT,
      undefined,
      WIRING,
      { update: { commit: V200, tag: 'v2.0.0' }, onMoved }
    );
    // Reviewed from each version the nodes are at
    expect(reviewGitVersion.mock.calls.map(([{ from }]) => from)).toEqual([
      V120,
      V130,
    ]);
    await click(button('Next: what changed from'));
    await click(button('Trust and move to v2.0.0'));
    expect(trustGitVersion).toHaveBeenCalledWith({
      repo: REPO,
      commit: V200,
      tag: 'v2.0.0',
    });
    expect(onMoved).not.toHaveBeenCalled();
    await click(button('Replace'));
    expect(replaced(onReplace)).toEqual([
      [[2, 3], at(V200, 'fx.convert')],
      [[4], at(V200, 'fx.invert')],
    ]);
    expect(onMoved).toHaveBeenCalledOnce();
  });

  it('updates to a version in use as it aligns on it, with no review', async () => {
    const onMoved = vi.fn();
    const { onReplace, reviewGitVersion } = await render(
      2,
      KEPT,
      undefined,
      WIRING,
      { update: { commit: V130, tag: 'v1.3.0' }, onMoved }
    );
    expect(reviewGitVersion).not.toHaveBeenCalled();
    expect(replaced(onReplace)).toEqual([
      [[2], at(V130, 'fx.convert')],
      [[4], at(V130, 'fx.invert')],
    ]);
    expect(onMoved).toHaveBeenCalledOnce();
  });

  it('upgrades the library from its newest version in use, aligning the others', async () => {
    const { onReplace, reviewGitVersion } = await render(
      2,
      KEPT,
      undefined,
      WIRING,
      {}
    );
    expect(
      document.querySelector("[data-testid='library-moves']")?.textContent
    ).toContain(
      `The dagboard has 3 Logic Bricks of ${REPO}, at v1.2.0 and v1.3.0.`
    );
    expect(
      document.querySelector("[data-testid='library-move-others']")
        ?.parentElement?.parentElement?.parentElement?.textContent
    ).toContain('Unticked, only the bricks at v1.3.0 move.');
    await click(document.querySelector("input[placeholder='Pick a version']"));
    expect(options('Pick a version').map((o) => o.textContent)).toEqual([
      'v2.0.0, the next major version, which may change its inputs and outputs',
      'main at 4444444, not released yet',
    ]);
    await click(option('v2.0.0', 'Pick a version'));
    expect(reviewGitVersion).toHaveBeenCalledTimes(2);
    await click(button('Next: what changed from'));
    await click(button('Trust and move to v2.0.0'));
    await click(button('Replace'));
    expect(replaced(onReplace)).toEqual([
      [[2, 3], at(V200, 'fx.convert')],
      [[4], at(V200, 'fx.invert')],
    ]);
  });
});

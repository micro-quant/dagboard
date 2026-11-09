// @vitest-environment jsdom
// The dagboard's error banner: the first failed node's error, and the others behind a
// "Show more" whose label counts them. A long brick name wraps inside the banner.
import { forwardRef, type ReactNode } from 'react';
import type { ErrorValue } from '@microquant/model/dashboards/types/DashboardWrapper';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DefaultAppearance } from '../../core/appearance/Appearance.types.ts';
import { renderWithAppearance } from '../../core/appearance/render-with-appearance.tsx';
import DashboardErrorWarning from './DashboardErrorWarning.tsx';

// The dagboard's state, which the banner reads through its context, and its nodes' errors
const dagboard = vi.hoisted(() => ({
  errors: {} as Record<string, ErrorValue>,
  state: {
    computeErrorMessage: null,
    nodesById: {},
    edges: [],
    nodeRunStates: {},
    inspect: () => {},
  } as Record<string, unknown>,
}));

vi.mock('../providers/DagboardProvider/DagboardProvider.tsx', () => ({
  useDagboardContext: (selector: (state: unknown) => unknown) =>
    selector(dagboard.state),
}));
vi.mock('../edit-mode/node/hooks/useDagErrorsByNodeId.ts', () => ({
  useDagErrorsByNodeId: () => dagboard.errors,
}));
vi.mock('../graph/show-in-graph.ts', () => ({ useShowInGraph: () => undefined }));
vi.mock('../widgets/failed-brick.ts', async (actual) => ({
  ...(await actual<object>()),
  useClearSelection: () => () => {},
}));
// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
  }),
}));
// Mantine's Spoiler shows its label only once it measures more than fits, which jsdom doesn't
vi.mock('@mantine/core', async (actual) => ({
  ...(await actual<object>()),
  Spoiler: ({ showLabel, children }: { showLabel: ReactNode; children: ReactNode }) => (
    <div>
      <button data-testid="show-more">{showLabel}</button>
      {children}
    </div>
  ),
}));

const DEFAULTS: DefaultAppearance = {
  fields: [],
  branding: {
    name: 'Edition',
    title: 'Edition Studio',
    logo: { light: '/light.svg', dark: '/dark.svg' },
  },
};

let unmount: (() => void) | undefined;

afterEach(() => {
  unmount?.();
  unmount = undefined;
});

/** The banner's "Show more" label, with `count` failed nodes, or null where it has none. */
async function showMoreWith(count: number) {
  dagboard.errors = Object.fromEntries(
    Array.from({ length: count }, (_, i) => [
      String(i + 1),
      { code: 'ERROR', msg: `node ${i + 1} failed` },
    ])
  );
  dagboard.state = {
    ...dagboard.state,
    nodesById: Object.fromEntries(
      Array.from({ length: count }, (_, i) => [
        i + 1,
        { type: 'function', functionId: `acme.shared/plan${i + 1}` },
      ])
    ),
  };
  const rendered = await renderWithAppearance(<DashboardErrorWarning />, {
    defaults: DEFAULTS,
  });
  unmount = rendered.unmount;
  const showMore = rendered.container.querySelector('[data-testid="show-more"]');
  return {
    label: showMore?.textContent ?? null,
    text: rendered.container.textContent,
    // What follows the Spoiler, before the actions
    after: showMore?.parentElement?.nextElementSibling as HTMLElement | null | undefined,
  };
}

describe("the dagboard's error banner", () => {
  it('has no "Show more" with one failed node', async () => {
    const { label, text } = await showMoreWith(1);

    expect(label).toBeNull();
    expect(text).toContain('node 1 failed');
  });

  it.each([
    [2, 'Show 1 more error'],
    [3, 'Show 2 more errors'],
  ])(
    'counts the errors "Show more" shows with %i failed nodes',
    async (count, expected) => {
      const { label, text } = await showMoreWith(count);

      expect(label).toBe(expected);
      for (let i = 1; i <= count; i++) expect(text).toContain(`node ${i} failed`);
    }
  );

  // "Show more" and the actions under it are about 20 px tall, under WCAG's 24 px pointer target,
  // so they need a gap between them for the spacing exception
  it('leaves a gap between "Show more" and the actions under it', async () => {
    const { after } = await showMoreWith(2);

    expect(after?.getAttribute('style')).toContain('var(--mantine-spacing-xs)');
  });

  it("wraps a long brick name inside the banner's body, rather than widening it", async () => {
    dagboard.errors = { '7': { code: 'ERROR', msg: 'failed' } };
    dagboard.state = {
      ...dagboard.state,
      nodesById: { 7: { type: 'function', functionId: 'acme.shared/feeds.mock.sector_returns' } },
    };
    const rendered = await renderWithAppearance(<DashboardErrorWarning />, {
      defaults: DEFAULTS,
    });
    unmount = rendered.unmount;
    const body = rendered.container.querySelector('.mantine-Alert-body')!;
    const message = rendered.container.querySelector('.mantine-Alert-message')!;

    expect(getComputedStyle(body).minWidth).toMatch(/^0(px)?$/);
    expect(getComputedStyle(message).overflowWrap).toBe('anywhere');
  });
});

// @vitest-environment jsdom
// The footer of every printed page: the dagboard's title, which is "Untitled Dagboard"
// until the dagboard is saved, and its inputs' labels and values, each set apart so that an
// Arabic or Hebrew one keeps its place.
import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DefaultAppearance } from '../../../core/appearance/Appearance.types.ts';
import { renderWithAppearance } from '../../../core/appearance/render-with-appearance.tsx';
import { PrintFooter } from './ReportPrint.tsx';

// The dagboard's state, which the footer reads through its context
const dagboard = vi.hoisted(() => ({
  state: {
    dashboard: { id: 'prices' },
    resultsAt: null,
    snapshotShown: false,
    nodesById: {},
    hiddenNodeIds: [],
    widgetValuesById: {},
  } as Record<string, unknown>,
}));

vi.mock('../../providers/DagboardProvider/DagboardProvider.tsx', () => ({
  useDagboardContext: (selector: (state: unknown) => unknown) =>
    selector(dagboard.state),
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

/** The footer's title, for the dagboard `id`. */
async function titleOf(id: string) {
  dagboard.state = { ...dagboard.state, dashboard: { id } };
  const rendered = await renderWithAppearance(<PrintFooter />, {
    defaults: DEFAULTS,
  });
  unmount = rendered.unmount;
  return rendered.container.querySelector('.report-print-footer strong')!
    .textContent;
}

describe("the printed pages' footer", () => {
  it("writes a saved dagboard's name", async () => {
    expect(await titleOf('prices')).toBe('prices');
  });

  it('writes "Untitled Dagboard" for a dagboard not saved yet, as the rest of the app does', async () => {
    expect(await titleOf(NEW_PAGE_ID)).toBe('Untitled Dagboard');
  });
});

describe("the printed pages' inputs", () => {
  it('sets each Arabic label and value apart, so a value stays beside its own label', async () => {
    const input = (label: string) => ({ type: 'inpWidget', label });
    const value = (value: string, type = 'str') => [
      { name: '', container: 'scalar', type, value },
    ];
    dagboard.state = {
      ...dagboard.state,
      nodesById: {
        1: input('Region'),
        2: input('العدد'),
        3: input('Year'),
      },
      widgetValuesById: {
        1: value('الشمال'),
        2: value('5'),
        3: value('2024'),
      },
    };
    const rendered = await renderWithAppearance(<PrintFooter />, {
      defaults: DEFAULTS,
    });
    unmount = rendered.unmount;
    expect(
      rendered.container.querySelector('[data-testid="report-footer-inputs"]')!
        .textContent
    ).toBe(
      'Region: \u2068الشمال\u2069 · \u2068العدد\u2069: 5 · Year: 2024'
    );
  });
});

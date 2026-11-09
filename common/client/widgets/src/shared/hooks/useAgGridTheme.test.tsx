// @vitest-environment jsdom
// AG Grid's focus: a focused cell's border and a focused header cell's or checkbox's ring are in
// the primary's text colour, whole, which is 3:1 or more on the table's rows and header in both
// schemes, where the grid's accent is the primary's fill and its ring half of it.
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { themeQuartz } from 'ag-grid-community';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

import useAgGridTheme, { FOCUS_COLOR } from './useAgGridTheme.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Mantine reads the system's scheme, which jsdom has no matchMedia for
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
})) as unknown as typeof window.matchMedia;

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

function Probe() {
  useAgGridTheme();
  return null;
}

it("draws the grid's focus in the primary's text colour, in both schemes", async () => {
  expect(FOCUS_COLOR).toBe('var(--mantine-color-anchor)');
  for (const scheme of ['light', 'dark'] as const) {
    const withParams = vi.spyOn(themeQuartz, 'withParams');
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    await act(async () =>
      root.render(
        <MantineProvider forceColorScheme={scheme}>
          <Probe />
        </MantineProvider>
      )
    );
    expect(withParams).toHaveBeenCalled();
    const params = withParams.mock.calls.at(-1)![0] as Record<string, unknown>;
    expect(params.rangeSelectionBorderColor, scheme).toBe(FOCUS_COLOR);
    expect(params.focusShadow, scheme).toEqual({ spread: 2, color: FOCUS_COLOR });
    act(() => root.unmount());
    withParams.mockRestore();
  }
});

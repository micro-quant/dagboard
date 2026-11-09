// @vitest-environment jsdom
// Delete Row and Delete Column remove the actions button whose menu they're in, which the menu gives
// the focus back to as it closes: the focus stays in the table, on a neighbouring actions button, or
// on the toolbar's Add Row once no row is left.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { MantineEmotionProvider } from '@mantine/emotion';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  CustomTableCreator,
  type ColumnState,
  type TableDataState,
} from './CustomTableCreator.tsx';

beforeAll(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no matchMedia, which Mantine reads for the color scheme and the breakpoints
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
  // nor ResizeObserver, which the table reads
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  // The table draws the rows and columns that fit its box, which jsdom's would leave none of
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ width: 800, height: 600 })
  );
});

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

const COLUMNS: ColumnState[] = [
  { name: 'id', id: 'id', dataType: 'int', isIndex: true },
  { name: 'value', id: 'value', dataType: 'float' },
  { name: 'weight', id: 'weight', dataType: 'float' },
];

/**
 * Renders the editor holding its own columns and rows, as the Inputs panel does. The table draws
 * only the columns that fit its box, and with all three the rows' actions are past its edge.
 */
function draw(rows: TableDataState[], start = COLUMNS.slice(0, 2)) {
  function Editor() {
    const [columns, setColumns] = useState(start);
    const [data, setData] = useState(rows);
    return (
      <CustomTableCreator
        columns={columns}
        data={data}
        onColumnsChange={setColumns}
        onDataChange={setData}
      />
    );
  }
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <MantineProvider>
        <MantineEmotionProvider>
          <Editor />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
  return container;
}

const buttons = (container: HTMLElement, label: string) => [
  ...container.querySelectorAll<HTMLButtonElement>(
    `button[aria-label="${label}"]`
  ),
];

const wait = (ms: number) =>
  act(() => new Promise((resolve) => setTimeout(resolve, ms)));

/** Opens `button`'s menu with the focus on it and chooses its item that starts with `item`. */
async function choose(button: HTMLButtonElement, item: string) {
  button.focus();
  act(() => button.click());
  await wait(50);
  const found = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ].find((it) => it.textContent?.startsWith(item));
  expect(found, item).toBeDefined();
  act(() => found!.click());
  // Past the menu's close and the checks that follow it
  await wait(300);
}

describe('the focus after a delete', () => {
  it('goes to the row before after Delete Row on the last row', async () => {
    const container = draw([
      { id: 1, value: 2 },
      { id: 4, value: 5 },
    ]);
    const [first, last] = buttons(container, 'Row actions');
    await choose(last!, 'Delete Row');
    expect(last!.isConnected).toBe(false);
    expect(document.activeElement).toBe(first);
  });

  it('goes to Add Row after Delete Row on the only row', async () => {
    const container = draw([{ id: 1, value: 2 }]);
    await choose(buttons(container, 'Row actions')[0]!, 'Delete Row');
    expect(buttons(container, 'Row actions')).toEqual([]);
    expect(document.activeElement).toBe(buttons(container, 'Add Row')[0]);
  });

  it('goes to the next column after Delete Column, else the one before', async () => {
    const container = draw([{ id: 1, value: 2, weight: 3 }], COLUMNS);
    const [id, value, weight] = buttons(container, 'Column actions');
    await choose(value!, 'Delete Column');
    expect(value!.isConnected).toBe(false);
    expect(document.activeElement).toBe(weight);

    await choose(weight!, 'Delete Column');
    expect(weight!.isConnected).toBe(false);
    expect(document.activeElement).toBe(id);
  });
});

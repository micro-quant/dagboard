// @vitest-environment jsdom
// A press's waits, which tell a click from a double click, end with the table: one that
// unmounts while a press waits selects nothing after it has gone.
import { act, type MouseEvent } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { useCellPress } from './useCellPress.ts';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | undefined;
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  vi.useRealTimers();
});

const press = () => ({ preventDefault: () => {} }) as unknown as MouseEvent;

function renderPress(selectionType: 'cell' | 'range') {
  const onSelect = vi.fn();
  const selectCell = vi.fn();
  let handlers: ReturnType<typeof useCellPress> | undefined;
  function Table() {
    handlers = useCellPress({ selectionType, onSelect, keepCell: () => {}, selectCell });
    return null;
  }
  root = createRoot(document.createElement('div'));
  act(() => root!.render(<Table />));
  return { handlers: handlers!, onSelect, selectCell };
}

test('a click selects its cell once the wait for a second press ends', () => {
  const { handlers, selectCell } = renderPress('cell');
  handlers.onCellMouseDown(press(), 2, 3);
  handlers.onCellMouseUp(press(), 2, 3);
  vi.advanceTimersByTime(200);
  expect(selectCell).toHaveBeenCalledWith(2, 3);
});

test('a table that unmounts while a click waits selects no cell, and leaves no timer', () => {
  const { handlers, selectCell } = renderPress('cell');
  handlers.onCellMouseDown(press(), 2, 3);
  handlers.onCellMouseUp(press(), 2, 3);
  act(() => root!.unmount());
  root = undefined;
  expect(vi.getTimerCount()).toBe(0);
  vi.advanceTimersByTime(1000);
  expect(selectCell).not.toHaveBeenCalled();
});

test('a table that unmounts while a range press waits sends no range', () => {
  const { handlers, onSelect } = renderPress('range');
  handlers.onCellMouseDown(press(), 0, 0);
  handlers.onCellMouseUp(press(), 4, 2);
  act(() => root!.unmount());
  root = undefined;
  expect(vi.getTimerCount()).toBe(0);
  vi.advanceTimersByTime(1000);
  expect(onSelect).not.toHaveBeenCalled();
});

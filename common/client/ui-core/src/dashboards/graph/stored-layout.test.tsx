// @vitest-environment jsdom
import { act } from 'react';
import type { NodeType as DagboardNode } from '@microquant/model/dashboards/types/DashboardWrapper';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it } from 'vitest';

import type { AdditionalNodeProps } from './graph-model.ts';
import { storedLayoutKey, type LayoutPlace } from './layout-storage.ts';
import { useStoredLayout } from './stored-layout.ts';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => localStorage.clear());

// Two unwired nodes, as both dagboards have them
const NODES = {
  1: { type: 'function', inputs: [], outputs: [] },
  2: { type: 'function', inputs: [], outputs: [] },
} as unknown as Record<number, DagboardNode>;

const placeOf = (id: string): LayoutPlace => ({ org: 'local', bucket: 'mine', id });
const moved = (x: number, y: number): AdditionalNodeProps => ({
  position: { x, y },
  sourcePosition: 'right',
  targetPosition: 'left',
});
const keep = (id: string, layout: Record<number, AdditionalNodeProps>) =>
  localStorage.setItem(storedLayoutKey(placeOf(id)), JSON.stringify(layout));
const kept = (id: string) =>
  JSON.parse(localStorage.getItem(storedLayoutKey(placeOf(id))) ?? '{}') as Record<
    number,
    AdditionalNodeProps
  >;

it('reads the layout of the dagboard that opens in place of another, and keeps each one under its own key', () => {
  keep('a', { 1: moved(100, 200) });
  keep('b', { 1: moved(500, 600) });
  let shown: ReturnType<typeof useStoredLayout> | undefined;
  function Graph({ place }: { place: LayoutPlace }) {
    shown = useStoredLayout(place, NODES, []);
    return null;
  }
  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Graph place={placeOf('a')} />));
  expect(shown![0][1]!.position).toEqual({ x: 100, y: 200 });

  // Another dagboard opens in its place, with the graph still mounted
  act(() => root.render(<Graph place={placeOf('b')} />));
  expect(shown![0][1]!.position).toEqual({ x: 500, y: 600 });
  expect(kept('a')[1]!.position).toEqual({ x: 100, y: 200 });
  expect(kept('b')[1]!.position).toEqual({ x: 500, y: 600 });

  // A box moved there stays there, and back on the first, its own layout shows
  act(() => shown![1]((prev) => ({ ...prev, 2: moved(700, 800) })));
  expect(kept('b')[2]!.position).toEqual({ x: 700, y: 800 });
  act(() => root.render(<Graph place={placeOf('a')} />));
  expect(shown![0][1]!.position).toEqual({ x: 100, y: 200 });
  expect(shown![0][2]!.auto).toBe(true);
  expect(kept('a')[1]!.position).toEqual({ x: 100, y: 200 });
  expect(kept('a')[2]!.auto).toBe(true);
  act(() => root.unmount());
});

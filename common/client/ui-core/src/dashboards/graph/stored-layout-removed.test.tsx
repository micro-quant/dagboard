// @vitest-environment jsdom
// The graph editor's layout as nodes leave the dagboard and come back, as Discard puts them back,
// and as new ones take their ids.
import { act } from 'react';
import type { NodeType as DagboardNode } from '@microquant/model/dashboards/types/DashboardWrapper';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it } from 'vitest';

import { placeOnGraph } from '../edit-mode/placement.ts';
import type { AdditionalNodeProps } from './graph-model.ts';
import { storedLayoutKey } from './layout-storage.ts';
import { useStoredLayout } from './stored-layout.ts';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => localStorage.clear());

const PLACE = { org: 'local', bucket: 'mine', id: 'kept' };
const node = { type: 'function', inputs: [], outputs: [] } as unknown as DagboardNode;
const nodes = (...ids: number[]) =>
  Object.fromEntries(ids.map((id) => [id, node])) as Record<number, DagboardNode>;
const moved = (x: number, y: number): AdditionalNodeProps => ({
  position: { x, y },
  sourcePosition: 'right',
  targetPosition: 'left',
});
const kept = () =>
  JSON.parse(localStorage.getItem(storedLayoutKey(PLACE)) ?? '{}') as Record<
    number,
    AdditionalNodeProps
  >;

function renderGraph() {
  let shown: ReturnType<typeof useStoredLayout>[0] = {};
  function Graph({ nodesById }: { nodesById: Record<number, DagboardNode> }) {
    [shown] = useStoredLayout(PLACE, nodesById, []);
    return null;
  }
  const root = createRoot(document.createElement('div'));
  return {
    show: (nodesById: Record<number, DagboardNode>) => {
      // A new object each time, as the dagboard's store gives one after each change
      act(() => root.render(<Graph nodesById={{ ...nodesById }} />));
      return shown;
    },
    unmount: () => act(() => root.unmount()),
  };
}

it('puts a removed node that comes back where the user had put it', () => {
  localStorage.setItem(
    storedLayoutKey(PLACE),
    JSON.stringify({ 1: moved(10, 20), 2: moved(700, 300) })
  );
  const graph = renderGraph();
  expect(graph.show(nodes(1, 2))[2]!.position).toEqual({ x: 700, y: 300 });
  // Removed: its place stays
  expect(graph.show(nodes(1))[2]).toBeUndefined();
  expect(kept()[2]!.position).toEqual({ x: 700, y: 300 });
  // Put back, as by Discard
  expect(graph.show(nodes(1, 2))[2]!.position).toEqual({ x: 700, y: 300 });
  graph.unmount();
});

it("gives a node added with a removed node's id where it was added, or the automatic layout's place", () => {
  localStorage.setItem(
    storedLayoutKey(PLACE),
    JSON.stringify({ 1: moved(10, 20), 2: moved(700, 300) })
  );
  const graph = renderGraph();
  graph.show(nodes(1, 2));
  graph.show(nodes(1));
  // Added elsewhere than on the graph
  placeOnGraph(PLACE.id, 2, null);
  const added = graph.show(nodes(1, 2))[2]!;
  expect(added.auto).toBe(true);
  expect(added.position).not.toEqual({ x: 700, y: 300 });
  // Moved by the user, it stays there
  graph.show(nodes(1));
  placeOnGraph(PLACE.id, 2, { x: 50, y: 60 });
  expect(graph.show(nodes(1, 2))[2]!.position).toEqual({ x: 50, y: 60 });
  expect(graph.show(nodes(1, 2))[2]!.position).toEqual({ x: 50, y: 60 });
  graph.unmount();
});

it('drops the places of nodes the dagboard no longer has as it reads the layout', () => {
  localStorage.setItem(
    storedLayoutKey(PLACE),
    JSON.stringify({ 1: moved(10, 20), 3: moved(900, 900) })
  );
  const graph = renderGraph();
  graph.show(nodes(1, 2));
  expect(Object.keys(kept()).sort()).toEqual(['1', '2']);
  graph.unmount();
});

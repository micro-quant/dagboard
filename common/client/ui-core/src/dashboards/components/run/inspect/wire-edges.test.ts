// The edges a wire draws, the one that was clicked, the tab its value opens on, and the source's
// output each edge carries.
import type { Edge } from '@microquant/model/dashboards/types/DashboardWrapper';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { describe, expect, it } from 'vitest';

import {
  carriedValue,
  clickedEdge,
  edgeTab,
  firstTab,
  wireEdgesOf,
  type InspectedWire,
} from './wire-edges.ts';

const EDGES: Edge[] = [
  { sourceNodeId: 1, sourceVariableName: 'o0', targetNodeId: 2, targetVariableName: 'i0' },
  { sourceNodeId: 3, sourceVariableName: 'o0', targetNodeId: 2, targetVariableName: 'i2' },
  { sourceNodeId: 1, sourceVariableName: 'o1', targetNodeId: 2, targetVariableName: 'i1' },
];
const WIRE: InspectedWire = { sourceNodeId: 1, targetNodeId: 2 };
const CLICKED: InspectedWire = {
  ...WIRE,
  edge: { sourceVariableName: 'o1', targetVariableName: 'i1' },
};

describe("a wire's edges", () => {
  it('are the edges from its source box to its target box, in order', () => {
    expect(wireEdgesOf(EDGES, WIRE)).toEqual([EDGES[0], EDGES[2]]);
    expect(wireEdgesOf(EDGES, { sourceNodeId: 2, targetNodeId: 1 })).toEqual([]);
  });

  it('include the one clicked while the dagboard has it', () => {
    expect(clickedEdge(EDGES, CLICKED)).toBe(EDGES[2]);
    expect(clickedEdge(EDGES, WIRE)).toBeUndefined();
    expect(
      clickedEdge(EDGES, { ...CLICKED, edge: { sourceVariableName: 'o1', targetVariableName: 'i9' } })
    ).toBeUndefined();
  });

  it('open on the clicked edge, else the first, else none', () => {
    expect(edgeTab(EDGES[0]!)).toBe('o0 → i0');
    expect(firstTab(CLICKED, wireEdgesOf(EDGES, CLICKED))).toBe('o1 → i1');
    expect(firstTab(WIRE, wireEdgesOf(EDGES, WIRE))).toBe('o0 → i0');
    expect(firstTab(WIRE, [])).toBeNull();
  });

  it("carry the source's output of the edge's name, unless the source failed", () => {
    const o1 = { name: 'o1', container: 'scalar', type: 'int', value: 1 } as NamedVariable;
    expect(carriedValue({ values: [o1] }, EDGES[2]!)).toBe(o1);
    expect(carriedValue({ values: [o1] }, EDGES[0]!)).toBeUndefined();
    expect(carriedValue(undefined, EDGES[2]!)).toBeUndefined();
    expect(
      carriedValue({ values: [o1], error: { code: 'failed', msg: 'boom' } }, EDGES[2]!)
    ).toBeUndefined();
  });
});

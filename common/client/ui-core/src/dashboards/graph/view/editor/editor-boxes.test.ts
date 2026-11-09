// The graph editor's boxes and wires: each box where the layout puts it, at its measured size,
// with its slots, run state and error, and each wire from its output's handle to its input's once
// both boxes are measured.
import { PRIVATE_BUCKET, ROOT_ORG } from '@microquant/contracts/names';
import type {
  Edge,
  NodeType,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { describe, expect, it } from 'vitest';

import type { Scope } from '../../../../core/tenant/scope.ts';
import type { AdditionalNodeProps } from '../../graph-model.ts';
import type { BoxMeasure } from '../view-types.ts';
import { wireId } from '../wires.ts';
import {
  edgeOfWire,
  editorBoxes,
  editorWires,
  type EditorBoxSources,
} from './editor-boxes.ts';

const SCOPE: Scope = {
  org: ROOT_ORG,
  rootOrg: ROOT_ORG,
  privateBucket: PRIVATE_BUCKET,
  links: {
    home: () => '/',
    dashboards: () => '/dashboards',
    dashboard: () => '/dashboard',
    storedDashboard: () => '/dashboard',
    function: () => '/function',
    pagePath: (pathname) => pathname,
  },
};

const slot = (name: string): NamedVariable => ({
  name,
  type: 'int',
  container: 'scalar',
});

function fnNode(inputs: string[], outputs: string[]): NodeType {
  return {
    type: 'function',
    functionId: 'acme.fns/f',
    inputs: inputs.map(slot),
    outputs: outputs.map(slot),
    settings: [],
  };
}

const at = (x: number, y: number): AdditionalNodeProps => ({
  position: { x, y },
  sourcePosition: 'right',
  targetPosition: 'left',
});

// 1 feeds 2
const STORED: Record<number, NodeType & AdditionalNodeProps> = {
  1: { ...fnNode([], ['o0']), ...at(0, 0) },
  2: { ...fnNode(['i0', 'i1'], []), ...at(480, 96) },
};
const EDGES: Edge[] = [
  {
    sourceNodeId: 1,
    sourceVariableName: 'o0',
    targetNodeId: 2,
    targetVariableName: 'i0',
  },
  {
    sourceNodeId: 1,
    sourceVariableName: 'o0',
    targetNodeId: 2,
    targetVariableName: 'i1',
  },
];
const MEASURES: ReadonlyMap<string, BoxMeasure> = new Map([
  [
    '1',
    {
      width: 200,
      height: 80,
      handles: [{ slot: 'o0', type: 'source', x: 200, y: 40 }],
    },
  ],
  [
    '2',
    {
      width: 220,
      height: 120,
      handles: [{ slot: 'i0', type: 'target', x: 0, y: 30 }],
    },
  ],
]);

const SOURCES: EditorBoxSources = {
  functionErrors: {},
  computeErrors: {},
  nodeRunStates: {},
  slots: {},
  connecting: undefined,
  scope: SCOPE,
  functions: undefined,
  runtimes: [],
  measures: MEASURES,
};

describe("the graph editor's boxes", () => {
  it('puts each box where the layout does, at the size the view measured, or none yet', () => {
    const boxes = editorBoxes(STORED, {
      ...SOURCES,
      measures: new Map([['2', MEASURES.get('2')!]]),
    });
    expect(boxes.map(({ id, rect }) => ({ id, rect }))).toEqual([
      { id: '1', rect: { x: 0, y: 0, width: 0, height: 0 } },
      { id: '2', rect: { x: 480, y: 96, width: 220, height: 120 } },
    ]);
    expect(boxes.every((box) => typeof box.color === 'string')).toBe(true);
  });

  it("gives each box its node's slots to end a wire at, its run state and its brick's failure", () => {
    const [first, second] = editorBoxes(STORED, {
      ...SOURCES,
      functionErrors: { 2: 'not found' },
      nodeRunStates: { 1: 'running' },
      slots: { 2: { inputs: ['i1'], outputs: [] } },
      connecting: 'source',
    });
    expect(first!.data).toMatchObject({
      nodeId: 1,
      runState: 'running',
      selectableSlots: { inputs: [], outputs: [] },
      isConnecting: 'source',
      readOnly: false,
      compact: false,
    });
    expect(first!.data.highlight?.color).toBeUndefined();
    expect(second!.data.selectableSlots).toEqual({
      inputs: ['i1'],
      outputs: [],
    });
    expect(second!.data.highlight?.color).toBe('red');
  });
});

describe("the graph editor's wires", () => {
  const byId = new Map(
    editorBoxes(STORED, SOURCES).map((box) => [box.id, box])
  );

  it("draws a wire from its output's handle to its input's, once both are measured", () => {
    const wires = editorWires(EDGES, byId, MEASURES, { 1: 'done' });
    // i1's handle isn't measured, so its wire waits
    expect(wires).toHaveLength(1);
    expect(wires[0]).toMatchObject({
      id: wireId(EDGES[0]!),
      source: '1',
      target: '2',
      from: { x: 200, y: 40 },
      to: { x: 480, y: 126 },
      state: 'done',
    });
    expect(wires[0]!.label).toContain('o0');
    expect(wires[0]!.label).toContain('i0');
  });

  it('draws no wire to a box the layout has no place for', () => {
    expect(editorWires(EDGES, new Map(), MEASURES, {})).toEqual([]);
  });

  it("names a widget, its box and its wires, by the label its box shows, or its type where it has none", () => {
    const widget = (type: 'inpWidget' | 'vizWidget', label: string, subType: string) =>
      ({
        type,
        label,
        subType,
        inputs: type === 'vizWidget' ? [slot('input')] : [],
        outputs: type === 'inpWidget' ? [slot('selections')] : [],
        settings: [],
      }) as unknown as NodeType;
    const stored: Record<number, NodeType & AdditionalNodeProps> = {
      1: { ...widget('inpWidget', 'Service', 'Single Select'), ...at(0, 0) },
      2: { ...fnNode(['service'], ['o0']), ...at(240, 0) },
      3: { ...widget('vizWidget', '', 'Line Chart'), ...at(480, 0) },
    };
    const boxes = editorBoxes(stored, SOURCES);
    expect(boxes.map(({ data }) => data.label)).toEqual([
      '1 Service',
      '2 f',
      '3 Line Chart',
    ]);
    const measures: ReadonlyMap<string, BoxMeasure> = new Map([
      ['1', { width: 200, height: 80, handles: [{ slot: 'selections', type: 'source', x: 200, y: 40 }] }],
      ['2', { width: 200, height: 80, handles: [{ slot: 'service', type: 'target', x: 0, y: 40 }, { slot: 'o0', type: 'source', x: 200, y: 40 }] }],
      ['3', { width: 200, height: 80, handles: [{ slot: 'input', type: 'target', x: 0, y: 40 }] }],
    ]);
    const wires = editorWires(
      [
        { sourceNodeId: 1, sourceVariableName: 'selections', targetNodeId: 2, targetVariableName: 'service' },
        { sourceNodeId: 2, sourceVariableName: 'o0', targetNodeId: 3, targetVariableName: 'input' },
      ],
      new Map(boxes.map((box) => [box.id, box])),
      measures,
      {}
    );
    expect(wires.map(({ label }) => label)).toEqual([
      '1 Service selections → 2 f service',
      '2 f o0 → 3 Line Chart input',
    ]);
  });

  it('finds the edge a wire draws', () => {
    const [wire] = editorWires(EDGES, byId, MEASURES, {});
    expect(edgeOfWire(EDGES, wire!)).toBe(EDGES[0]);
    expect(edgeOfWire(EDGES, { ...wire!, id: 'gone' })).toBeUndefined();
  });
});

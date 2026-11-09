import type { DagCompute } from '@microquant/api-core';
import type { DAGJson } from '@microquant/contracts/shared/dag';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import type {
  DashboardWrapper,
  FunctionNode,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { toDag } from '@microquant/model/dashboards/utils/converters/dag.converter';
import fromDashboard from '@microquant/model/dashboards/utils/converters/dashboard-converter/dashboard-converter';
import keptParts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/kept-parts.json';
import { getMockMMDashboardWrapper } from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/market-movers/getMockMMDashboardWrapper';
import { toWireTypesNamedValue } from '@microquant/model/dashboards/utils/converters/wire-types-named-value-converter';
import { mapSlots } from '@microquant/model/dashboards/utils/slot-mapping';
import { cloneDeep } from 'lodash-es';
import { describe, expect, test, vi } from 'vitest';

import { fakeBackend } from '../../../core/backend/fake-backend.ts';
import {
  fakeComputeStream,
  type FakeStreamCall,
} from '../../../core/backend/fake-compute-stream.ts';
import { defaultWidgetRegistry } from '../../widgets/widgetRegistry.ts';
import { createDagboardStore } from './DagboardProvider.tsx';
import { computingDag, withDescendants } from './utils/dag-parts.ts';
import { bricksPlacedIn } from './utils/dagboard-layout.ts';
import type { DagboardResults } from './utils/dagboard-results.ts';
import { fakeDagboardResults } from './utils/fake-dagboard-results.ts';

type DagboardStore = ReturnType<typeof createDagboardStore>;

function newStore(
  wrapper: DashboardWrapper = getMockMMDashboardWrapper('Market Movers'),
  dagCompute: DagCompute = fakeBackend().dagCompute,
  results?: DagboardResults
) {
  return createDagboardStore(
    wrapper,
    defaultWidgetRegistry,
    vi.fn(),
    true,
    false,
    [],
    vi.fn() as unknown as Parameters<typeof createDagboardStore>[6],
    dagCompute,
    results
  );
}

describe('addEdge', () => {
  // In the Market Movers dagboard, node 1 leads to 23, which leads to 22 and then 6
  test('refuses an edge that would close a cycle', () => {
    const store = newStore();
    const edgesBefore = store.getState().edges;
    store.getState().addEdge({
      sourceNodeId: 6,
      sourceVariableName: '',
      targetNodeId: 1,
      targetVariableName: 'ids',
    });
    expect(store.getState().edges).toEqual(edgesBefore);
  });

  test('refuses an edge from a node to itself', () => {
    const store = newStore();
    const edgesBefore = store.getState().edges;
    store.getState().addEdge({
      sourceNodeId: 23,
      sourceVariableName: '',
      targetNodeId: 23,
      targetVariableName: 'ids',
    });
    expect(store.getState().edges).toEqual(edgesBefore);
  });

  test('adds an edge that closes no cycle', () => {
    const store = newStore();
    const edge = {
      sourceNodeId: 1,
      sourceVariableName: '',
      targetNodeId: 6,
      targetVariableName: 'extra',
    };
    store.getState().addEdge(edge);
    expect(store.getState().edges).toContainEqual(edge);
  });
});

describe('replacing a brick', () => {
  // In the Market Movers dagboard, node 23 feeds node 22's `ts`, and 22's output feeds node 6
  const next: FunctionNode = {
    type: 'function',
    functionId: 'test.shared/examples/v02.stats.zscore',
    inputs: [{ name: 'series', type: 'float', container: 'series' }],
    outputs: [{ name: '', type: 'unknown', container: 'dataframe' }],
    settings: [],
    doc: 'z-scores',
  };

  test('replaceBrick keeps the node and moves its wires, and Discard changes undoes it', () => {
    const store = newStore();
    const before = store.getState();
    const dropped = store
      .getState()
      .replaceBrick([22], next, mapSlots(before.nodesById[22]!, next));
    expect(dropped).toEqual({ edges: [], aliases: {} });
    const after = store.getState();
    expect(after.nodesById[22]).toMatchObject({
      functionId: next.functionId,
      inputs: next.inputs,
      settings: before.nodesById[22]!.settings,
    });
    expect(after.edges).toContainEqual({
      sourceNodeId: 23,
      sourceVariableName: '',
      targetNodeId: 22,
      targetVariableName: 'series',
    });
    expect(after.edges).toHaveLength(before.edges.length);

    store.getState().discardChanges();
    expect(store.getState().nodesById[22]).toEqual(before.nodesById[22]);
    expect(store.getState().edges).toEqual(before.edges);
  });

  test("updateNode drops the wires of a function node's slots that went, as the out-of-sync fix leaves them", () => {
    const store = newStore();
    const edgesBefore = store.getState().edges;
    store.getState().updateNode(22, { outputs: [] });
    expect(store.getState().edges).toEqual(
      edgesBefore.filter((edge) => edge.sourceNodeId !== 22)
    );
  });

  // In the Market Movers dagboard, the Multi Select (node 1) feeds node 23's `ids`, and the Date
  // Range (node 18) feeds the start and end dates of nodes 19 and 23
  test("switching an Input Brick's type drops the wires its new outputs don't fit, and resets their values", () => {
    const store = newStore();
    const multi = store.getState().nodesById[1]!;
    store.getState().updateNode(1, {
      ...multi,
      subType: 'Single Select',
      outputs: [
        { name: '', type: 'str', container: 'scalar', defaultValue: null },
      ],
    } as never);
    const range = store.getState().nodesById[18]!;
    store.getState().updateNode(18, {
      ...range,
      subType: 'Date Picker',
      outputs: [
        { name: '', type: 'date', container: 'scalar', defaultValue: null },
      ],
    } as never);
    const { edges, widgetValuesById } = store.getState();
    expect(
      edges.filter((edge) => [1, 18].includes(edge.sourceNodeId))
    ).toEqual([]);
    expect(widgetValuesById[1]).toEqual([
      { name: '', type: 'str', container: 'scalar', defaultValue: null, value: null },
    ]);
    expect(widgetValuesById[18]).toEqual([
      { name: '', type: 'date', container: 'scalar', defaultValue: null, value: null },
    ]);
  });

  test("switching a widget's type to one with the same outputs keeps its wires and values", () => {
    const store = newStore();
    const { edges, widgetValuesById } = store.getState();
    const range = store.getState().nodesById[18]!;
    store.getState().updateNode(18, { ...range, label: 'Dates' } as never);
    expect(store.getState().edges).toBe(edges);
    expect(store.getState().widgetValuesById[18]).toBe(widgetValuesById[18]);
  });

  test("switching a visualization's type drops the wires into inputs it no longer has", () => {
    const store = newStore();
    const table = store.getState().nodesById[6]!;
    // node 22 feeds the Table's '' input, a table; a Line Chart takes a series
    store.getState().updateNode(6, {
      ...table,
      subType: 'Line Chart',
      inputs: [{ name: '', type: 'float', container: 'series' }],
      outputs: [],
    } as never);
    const { edges, widgetValuesById } = store.getState();
    expect(edges.filter((edge) => edge.targetNodeId === 6)).toEqual([]);
    // and the wire from its selection, an output it no longer has
    expect(edges.filter((edge) => edge.sourceNodeId === 6)).toEqual([]);
    expect(widgetValuesById[6]).toEqual([]);
  });

  test('updateNode keeps the wires when the slots stay', () => {
    const store = newStore();
    const edgesBefore = store.getState().edges;
    store.getState().updateNode(22, { functionId: 'mq.other' });
    store
      .getState()
      .updateNode(22, { inputs: [...store.getState().nodesById[22]!.inputs] });
    expect(store.getState().edges).toBe(edgesBefore);
  });
});

describe('createNewNode', () => {
  // In kept-parts, studio shows nodes 1, 2 and 3. Nodes 4 to 7 are kept, and node 9 has only a default value.
  test('gives a new node an id no kept node or default value uses', () => {
    const wrapper = fromDashboard(
      'test',
      'mq',
      'kept-parts',
      keptParts as unknown as DagboardJson,
      {},
      defaultWidgetRegistry
    );
    const store = newStore(wrapper);
    expect(Object.keys(store.getState().nodesById)).toEqual(['1', '2', '3']);
    const newNodeId = store
      .getState()
      .createNewNode(cloneDeep(store.getState().nodesById[2]!));
    expect(newNodeId).toBe(10);
  });

  // Node 1 of Market Movers is an input widget
  test("starts an input widget's outputs at their defaults, and a float with none at NaN", () => {
    const store = newStore();
    const node = cloneDeep(store.getState().nodesById[1]!);
    node.outputs = [
      { name: 'x', type: 'float', container: 'scalar' },
      { name: 'n', type: 'int', container: 'scalar', defaultValue: 3 },
      { name: 's', type: 'str', container: 'scalar' },
    ];
    const newNodeId = store.getState().createNewNode(node);
    const values = store.getState().widgetValuesById[newNodeId]!;
    expect(values.map((v) => v.value)).toEqual([NaN, 3, undefined]);
  });
});

describe('output aliases', () => {
  // In the Market Movers dagboard, node 23 feeds node 22, and both are bricks
  test('clears an alias set to empty, and stores nothing under ""', () => {
    const store = newStore();
    const { updateAlias } = store.getState();
    expect(updateAlias('a', 23, 'x')).toBe(true);
    expect(updateAlias('b', 22, 'y')).toBe(true);
    expect(updateAlias('', 23, 'x')).toBe(true);
    expect(updateAlias('', 22, 'y')).toBe(true);
    expect(store.getState().nodeAliases).toEqual({});
  });

  test("clears several of a brick's aliases in one save, and leaves the others", () => {
    const store = newStore();
    const { updateAlias } = store.getState();
    updateAlias('a', 23, 'x');
    updateAlias('b', 23, 'y');
    updateAlias('c', 22, 'z');
    // As the editor's Save passes each output's field that changed
    expect(updateAlias('', 23, 'x')).toBe(true);
    expect(updateAlias('', 23, 'y')).toBe(true);
    expect(store.getState().nodeAliases).toEqual({
      c: { nodeId: 22, slotKey: 'z' },
    });
    // A cleared alias is free for another output
    expect(updateAlias('a', 22, 'w')).toBe(true);
  });

  test("drops a removed node's aliases, so the next node, with its id, has none, and Discard puts them back", () => {
    const store = newStore();
    const { updateAlias, removeNode, createNewNode } = store.getState();
    const node = cloneDeep(store.getState().nodesById[22]!);
    const added = createNewNode(cloneDeep(node));
    store.getState().updateAlias('prices', added, 'out');
    updateAlias('kept', 23, 'x');
    removeNode(added);
    expect(store.getState().nodeAliases).toEqual({
      kept: { nodeId: 23, slotKey: 'x' },
    });
    // The next node gets the removed one's id, without its alias, which another can take
    expect(store.getState().createNewNode(cloneDeep(node))).toBe(added);
    expect(
      Object.values(store.getState().nodeAliases).some(
        (slot) => slot.nodeId === added
      )
    ).toBe(false);
    expect(store.getState().updateAlias('prices', 23, 'y')).toBe(true);

    // The saved dagboard's aliases come back with its nodes
    const saved = newStore(
      (() => {
        const wrapper = getMockMMDashboardWrapper('Market Movers');
        wrapper.nodeAliases = { mm: { nodeId: 22, slotKey: '' } };
        return wrapper;
      })()
    );
    saved.getState().removeNode(22);
    expect(saved.getState().nodeAliases).toEqual({});
    saved.getState().discardChanges();
    expect(saved.getState().nodeAliases).toEqual({
      mm: { nodeId: 22, slotKey: '' },
    });
    expect(saved.getState().nodesById[22]).toBeDefined();
  });
});

// A store whose DagCompute streams what the test sends
function streamingStore(
  wrapper: DashboardWrapper = getMockMMDashboardWrapper('Market Movers')
) {
  const { computeStream, calls } = fakeComputeStream();
  const store = newStore(
    wrapper,
    fakeBackend({ dagCompute: { computeStream } }).dagCompute
  );
  return { store, calls };
}

const TICKERS: NamedVariable[] = [
  { name: '', container: 'array', type: 'str', value: ['AAPL'] },
];

// In the Market Movers dagboard, node 24 casts a string to the list that node 19 takes
const RESULTS_OF_24 = {
  results: { id: 24, results: { items: TICKERS.map(toWireTypesNamedValue) } },
};

// Opens the Market Movers dagboard, with node 24's results
async function openedStore() {
  const { store, calls } = streamingStore();
  const { nodesById, edges } = store.getState();
  const opened = store
    .getState()
    .computeFirstValues(toDag(nodesById, edges), {});
  calls[0]!.send(RESULTS_OF_24);
  calls[0]!.end();
  await opened;
  expect(store.getState().resultsByNodeId[24]?.values[0]?.value).toEqual([
    'AAPL',
  ]);
  return { store, calls };
}

describe('a run', () => {
  const arc = (source: number, target: number) => ({
    source: { nodeId: source, slotKey: '' },
    target: { nodeId: target, slotKey: 'x' },
  });
  // 1 and 2 feed 3, which feeds 4. 5 has no arcs.
  const DAG: DAGJson = {
    nodes: {
      1: { widget: {} },
      2: { function: { functionId: 'f.two' } },
      3: { function: { functionId: 'f.three' } },
      4: { widget: {} },
      5: { function: { functionId: 'f.five' } },
    },
    arcs: [arc(1, 3), arc(2, 3), arc(3, 4)],
  };

  test("applies each node's results as they arrive, and infers the other nodes' states", async () => {
    const { store, calls } = streamingStore();
    const opened = store.getState().computeFirstValues(DAG, {});

    expect(calls).toHaveLength(1);
    expect(calls[0]!.req).toEqual({ dag: DAG, outputFixtures: {} });
    expect(calls[0]!.signal?.aborted).toBe(false);
    expect(store.getState().computeStatus).toBe('computing');
    expect(store.getState().nodeRunStates).toEqual({
      1: 'running',
      2: 'running',
      3: 'queued',
      4: 'queued',
      5: 'running',
    });
    expect(store.getState().nodeLoadingStates[3]).toBe('loading');

    const logs = [{ type: 'STDOUT' as const, message: 'two\n' }];
    calls[0]!.send({ computationUuid: 'c-1' }, { results: { id: 2, logs } });
    await vi.waitFor(() =>
      expect(store.getState().nodeRunStates[2]).toBe('done')
    );
    expect(store.getState().resultsByNodeId[2]?.logs).toEqual(logs);
    expect(store.getState().nodeLoadingStates[2]).toBe('idle');
    expect(store.getState().nodeLoadingStates[3]).toBe('loading');
    expect(store.getState().run).toMatchObject({
      computationUuid: 'c-1',
      functionIds: { 2: 'f.two', 3: 'f.three', 5: 'f.five' },
      nodeCount: 5,
      doneCount: 1,
      failedCount: 0,
      resultNodeIds: [2],
    });

    // 4's results come before 3's, so 3, and 1 that feeds it, are done too
    calls[0]!.send({ results: { id: 4 } });
    await vi.waitFor(() =>
      expect(store.getState().nodeRunStates).toEqual({
        1: 'done',
        2: 'done',
        3: 'done',
        4: 'done',
        5: 'running',
      })
    );

    calls[0]!.send({
      results: { id: 5, error: { code: 'COMPUTATION_ERROR', message: 'no' } },
    });
    calls[0]!.end();
    await opened;
    expect(store.getState().nodeRunStates[5]).toBe('failed');
    expect(store.getState().run).toMatchObject({
      outcome: 'done',
      doneCount: 4,
      failedCount: 1,
    });
    expect(store.getState().computeStatus).toBe('computed');
    expect(store.getState().computeErrorMessage).toBeNull();
  });

  test('a node without results of its own is done when the run ends', async () => {
    const { store, calls } = streamingStore();
    const opened = store.getState().computeFirstValues(DAG, {});
    calls[0]!.end();
    await opened;
    expect(Object.values(store.getState().nodeRunStates)).toEqual(
      Array(5).fill('done')
    );
  });

  test('Cancel aborts its signal, and the nodes without results keep their values, with no error', async () => {
    const { store, calls } = await openedStore();

    // Refresh shows no loaders
    store.getState().forceDagRecompute();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(store.getState().nodeRunStates[24]).toBe('queued');
    expect(store.getState().nodeLoadingStates[24]).toBe('re-loading');
    calls[1]!.send({ results: { id: 18 } });
    await vi.waitFor(() =>
      expect(store.getState().nodeRunStates[18]).toBe('done')
    );

    store.getState().cancelRuns();
    expect(calls[1]!.signal?.aborted).toBe(true);
    await vi.waitFor(() =>
      expect(store.getState().run?.outcome).toBe('cancelled')
    );
    expect(store.getState().nodeRunStates[18]).toBe('done');
    expect(store.getState().nodeRunStates[24]).toBe('cancelled');
    expect(store.getState().nodeLoadingStates[24]).toBe('idle');
    expect(store.getState().resultsByNodeId[24]?.values[0]?.value).toEqual([
      'AAPL',
    ]);
    expect(store.getState().resultsByNodeId[24]?.error).toBeUndefined();
    expect(store.getState().computeErrorMessage).toBeNull();
  });

  test('a status part way through fails the nodes without results, which keep their values', async () => {
    const { store, calls } = await openedStore();

    store.getState().forceDagRecompute();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    calls[1]!.send({ computationUuid: 'c-2' }, { results: { id: 18 } });
    calls[1]!.end({ code: 4, message: 'deadline exceeded', details: [] });

    await vi.waitFor(() =>
      expect(store.getState().run?.outcome).toBe('failed')
    );
    expect(store.getState().run).toMatchObject({
      computationUuid: 'c-2',
      errorMessage: 'deadline exceeded',
      resultNodeIds: [18],
    });
    expect(store.getState().nodeRunStates[18]).toBe('done');
    expect(store.getState().nodeRunStates[24]).toBe('failed');
    expect(store.getState().resultsByNodeId[24]?.values[0]?.value).toEqual([
      'AAPL',
    ]);
    expect(store.getState().computeErrorMessage).toContain(
      "Couldn't compute the dagboard"
    );
  });

  test('a cancelled first run still marks the dagboard computed', async () => {
    const { store, calls } = streamingStore();
    const opened = store.getState().computeFirstValues(DAG, {});
    store.getState().cancelRuns();
    await opened;
    expect(calls[0]!.signal?.aborted).toBe(true);
    expect(store.getState().computeStatus).toBe('computed');
    expect(Object.values(store.getState().nodeRunStates)).toEqual(
      Array(5).fill('cancelled')
    );
  });

  test('only the run that started on a node last changes its values and state', async () => {
    const { store, calls } = streamingStore();
    const { nodesById, edges } = store.getState();
    // the first run is outside the lock, so an input change computes alongside it
    const opened = store
      .getState()
      .computeFirstValues(toDag(nodesById, edges), {});
    store.getState().updateInputWidgetValue(1, TICKERS);
    await vi.waitFor(() => expect(calls).toHaveLength(2));

    // node 24 takes no input from node 1, but node 19 does through it, so the input's run has it
    calls[1]!.send(RESULTS_OF_24);
    calls[1]!.end();
    await vi.waitFor(() => expect(store.getState().run?.seq).toBe(1));
    calls[0]!.send({
      results: { id: 24, error: { code: 'COMPUTATION_ERROR', message: 'old' } },
    });
    calls[0]!.end();
    await opened;

    expect(store.getState().nodeRunStates[24]).toBe('done');
    expect(store.getState().resultsByNodeId[24]?.error).toBeUndefined();
    expect(store.getState().run?.outcome).toBe('done');
  });

  test('whenIdle waits until no node loads, and resultsAt is when a node last got its results', async () => {
    const { store, calls } = streamingStore();
    expect(store.getState().resultsAt).toBeNull();
    await store.getState().whenIdle();

    const opened = store.getState().computeFirstValues(DAG, {});
    let idle = false;
    const waiting = store
      .getState()
      .whenIdle()
      .then(() => {
        idle = true;
      });
    const before = Date.now();
    calls[0]!.send({ computationUuid: 'c-1' }, { results: { id: 2 } });
    await vi.waitFor(() =>
      expect(store.getState().nodeRunStates[2]).toBe('done')
    );
    expect(store.getState().resultsAt).toBeGreaterThanOrEqual(before);
    // 3 still loads
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(idle).toBe(false);

    calls[0]!.end();
    await opened;
    await waiting;
    expect(idle).toBe(true);
  });
});

describe('a removed brick', () => {
  // A new Logic Brick, with no inputs
  const brick: FunctionNode = {
    type: 'function',
    functionId: 'test.shared/examples/v02.new',
    inputs: [],
    outputs: [{ name: '', type: 'int', container: 'scalar' }],
    settings: [],
    doc: '',
  };

  // Node 29, the Market Movers dagboard's highest id, runs while it's removed, and the brick added
  // next gets its id
  test('takes its run with it, so the next brick added with its id starts as not run', async () => {
    const { store, calls } = streamingStore();
    const { nodesById, edges } = store.getState();
    const opened = store
      .getState()
      .computeFirstValues(toDag(nodesById, edges), {});
    expect(store.getState().nodeRunStates[29]).toBe('queued');

    store.getState().removeNode(29);
    const added = store.getState().createNewNode(cloneDeep(brick));
    expect(added).toBe(29);
    expect(store.getState().nodeRunStates[29]).toBeUndefined();
    expect(store.getState().nodeLoadingStates[29]).toBeUndefined();

    // The removed brick's results arrive late, and the new one doesn't take them
    calls[0]!.send({
      results: {
        id: 29,
        results: { items: TICKERS.map(toWireTypesNamedValue) },
      },
    });
    calls[0]!.end();
    await opened;
    expect(store.getState().resultsByNodeId[29]).toBeUndefined();
    expect(store.getState().nodeRunStates[29]).toBeUndefined();
    expect(store.getState().nodeRunMs[29]).toBeUndefined();
  });

  test('computes again once Discard puts it back, as it comes back with no results', async () => {
    const { store, calls } = await openedStore();
    store.getState().removeNode(24);
    expect(store.getState().resultsByNodeId[24]).toBeUndefined();

    store.getState().discardChanges();
    expect(store.getState().nodesById[24]).toBeDefined();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(Object.keys(calls[1]!.req.dag?.nodes ?? {})).toContain('24');
    calls[1]!.send(RESULTS_OF_24);
    calls[1]!.end();
    await store.getState().whenIdle();
    expect(store.getState().resultsByNodeId[24]?.values[0]?.value).toEqual([
      'AAPL',
    ]);
  });

  test("computes nothing on Discard when the edits removed no brick that's put back", async () => {
    const { store, calls } = await openedStore();
    const added = store.getState().createNewNode(cloneDeep(brick));
    store.getState().removeNode(added);

    store.getState().discardChanges();
    await store.getState().whenIdle();
    expect(calls).toHaveLength(1);
  });
});

describe("a brick's output renamed, once the out-of-sync fix applies", () => {
  // In the Market Movers dagboard, node 25's output alone feeds chart 10, and node 28's chart 8
  const SERIES = {
    series: {
      index: {
        dimensions: [{ name: 'x', size: 1, values: { doubles: { items: [1] } } }],
      },
      values: { doubles: { items: [0.5] } },
    },
  };
  const fed = (id: number) => ({
    results: { id, inputs: { items: [{ name: '', value: SERIES }] } },
  });

  test('the chart its wire fed shows nothing, and a chart still wired keeps its values', async () => {
    const { store, calls } = streamingStore();
    const { nodesById, edges } = store.getState();
    const opened = store
      .getState()
      .computeFirstValues(toDag(nodesById, edges), {});
    calls[0]!.send(fed(10), fed(8));
    calls[0]!.end();
    await opened;
    expect(store.getState().valuesByNodeId[10]?.values).toHaveLength(1);

    // The fix gives the node the brick's output, by its new name, and drops the wire to the chart
    const node = store.getState().nodesById[25] as FunctionNode;
    store.getState().updateNode(25, {
      ...node,
      outputs: [{ name: 'sharpe', type: 'unknown', container: 'series' }],
    });
    expect(
      store.getState().edges.some((edge) => edge.targetNodeId === 10)
    ).toBe(false);

    store.getState().previewChanges();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    // Nothing feeds the chart, which the run answers with no inputs, as it does chart 8 here
    calls[1]!.send({ results: { id: 10 } }, { results: { id: 8 } });
    calls[1]!.end();
    await store.getState().whenIdle();
    expect(store.getState().nodeRunStates[10]).toBe('done');
    expect(store.getState().valuesByNodeId[10]?.values).toEqual([]);
    expect(store.getState().valuesByNodeId[8]?.values).toHaveLength(1);
  });
});

describe('an automatic refresh during a run longer than its interval', () => {
  test('a tick while a refresh runs adds no run, and the next tick once it ends refreshes', async () => {
    const { store, calls } = await openedStore();

    store.getState().refreshOnTick();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    // five ticks, of the dagboard and of a brick, while it runs
    for (let tick = 0; tick < 5; tick++) {
      store.getState().refreshOnTick(tick % 2 === 0 ? undefined : 24);
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toHaveLength(2);

    calls[1]!.end();
    await vi.waitFor(() => expect(store.getState().run?.outcome).toBe('done'));
    await store.getState().whenIdle();
    expect(calls).toHaveLength(2);
    store.getState().refreshOnTick(24);
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]!.req.subdagRoots).toEqual([24]);
    calls[2]!.end();
  });

  test('an input change waits only for the run in progress, not for the ticks during it', async () => {
    const { store, calls } = await openedStore();

    store.getState().refreshOnTick();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    store.getState().refreshOnTick();
    store.getState().updateInputWidgetValue(1, TICKERS);
    store.getState().refreshOnTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toHaveLength(2);

    calls[1]!.end();
    // the input change's run comes next
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]!.req.subdagRoots).toEqual([1]);
    calls[2]!.end();
    await store.getState().whenIdle();
    expect(calls).toHaveLength(3);
  });

  test("ticks of two bricks at the same moment both refresh, the second once the first's run ends", async () => {
    const { store, calls } = await openedStore();

    // As FunctionRefresher's timers do for two bricks with the same interval
    store.getState().refreshOnTick(24);
    store.getState().refreshOnTick(19);
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]!.req.subdagRoots).toEqual([24]);
    // the second waits, and a tick of its own meanwhile adds nothing
    store.getState().refreshOnTick(19);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toHaveLength(2);

    calls[1]!.end();
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]!.req.subdagRoots).toEqual([19]);
    calls[2]!.end();
    await store.getState().whenIdle();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toHaveLength(3);
  });

  test("the dagboard's tick during a brick's refresh runs once that ends, and an input change made meanwhile goes first", async () => {
    const { store, calls } = await openedStore();

    store.getState().refreshOnTick(24);
    store.getState().refreshOnTick();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    store.getState().updateInputWidgetValue(1, TICKERS);

    calls[1]!.end();
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]!.req.subdagRoots).toEqual([1]);
    calls[2]!.end();
    await vi.waitFor(() => expect(calls).toHaveLength(4));
    expect(calls[3]!.req.subdagRoots).not.toEqual([24]);
    expect(calls[3]!.req.subdagRoots).not.toEqual([1]);
    calls[3]!.end();
    await store.getState().whenIdle();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toHaveLength(4);
  });

  test('a tick waiting for a run is dropped when the runs are cancelled, as when the dagboard closes', async () => {
    const { store, calls } = await openedStore();

    store.getState().refreshOnTick(24);
    store.getState().refreshOnTick(19);
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    store.getState().cancelRuns();
    calls[1]!.end();
    await store.getState().whenIdle();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toHaveLength(2);
  });

  test('a tick while the first run computes, outside the lock, adds no run', async () => {
    const { store, calls } = streamingStore();
    const { nodesById, edges } = store.getState();
    const opened = store
      .getState()
      .computeFirstValues(toDag(nodesById, edges), {});
    await vi.waitFor(() => expect(calls).toHaveLength(1));

    store.getState().refreshOnTick();
    calls[0]!.end();
    await opened;
    await store.getState().whenIdle();
    expect(calls).toHaveLength(1);
  });
});

describe('automatic refreshes paused by the viewer', () => {
  test("a tick refreshes nothing while paused, Refresh still does, and ticks refresh again once resumed", async () => {
    const { store, calls } = await openedStore();

    store.getState().setAutoRefreshPaused(true);
    store.getState().refreshOnTick();
    store.getState().refreshOnTick(24);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toHaveLength(1);

    store.getState().forceDagRecompute();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    calls[1]!.end();
    await store.getState().whenIdle();

    store.getState().setAutoRefreshPaused(false);
    store.getState().refreshOnTick(24);
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]!.req.subdagRoots).toEqual([24]);
    calls[2]!.end();
  });

  test('a tick that waited for a run refreshes nothing when the pause came meanwhile', async () => {
    const { store, calls } = await openedStore();

    store.getState().refreshOnTick(24);
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    // waits for the brick's refresh to end
    store.getState().refreshOnTick(19);
    store.getState().setAutoRefreshPaused(true);

    calls[1]!.end();
    await store.getState().whenIdle();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toHaveLength(2);
  });
});

describe('Refresh clicked again while a run goes on', () => {
  test('queues one refresh, which computes the dagboard as it is when it starts', async () => {
    const { store, calls } = await openedStore();

    store.getState().forceDagRecompute();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    // four more clicks, and a brick's refresh, which the whole one waiting covers
    for (let click = 0; click < 4; click++) {
      store.getState().forceDagRecompute();
    }
    store.getState().forceDagRecompute(24);
    store.getState().updateInputWidgetValue(1, TICKERS);

    calls[1]!.end();
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]!.req.subdagRoots).not.toEqual([24]);
    calls[2]!.end();
    // the input change, queued after the clicks, runs next
    await vi.waitFor(() => expect(calls).toHaveLength(4));
    expect(calls[3]!.req.subdagRoots).toEqual([1]);
    calls[3]!.end();
    await store.getState().whenIdle();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toHaveLength(4);
  });

  test("a brick's refresh waiting doesn't hold back a whole one, and a click once the refresh starts queues another", async () => {
    const { store, calls } = await openedStore();

    store.getState().forceDagRecompute();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    store.getState().forceDagRecompute(24);
    store.getState().forceDagRecompute(24);
    store.getState().forceDagRecompute();

    calls[1]!.end();
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]!.req.subdagRoots).toEqual([24]);
    calls[2]!.end();
    await vi.waitFor(() => expect(calls).toHaveLength(4));
    expect(calls[3]!.req.subdagRoots).not.toEqual([24]);
    // the whole refresh has started, so a click now queues another
    store.getState().forceDagRecompute();
    calls[3]!.end();
    await vi.waitFor(() => expect(calls).toHaveLength(5));
    calls[4]!.end();
    await store.getState().whenIdle();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toHaveLength(5);
  });
});

describe("a Logic Brick's automatic refresh, with results on demand", () => {
  // In the Market Movers dagboard, node 24 feeds node 19's ids, and 19 feeds 28, which no shown widget needs
  test('runs from the brick with its wired inputs, and drops the old values of the descendants it leaves out', async () => {
    const { computeStream, calls } = fakeComputeStream();
    const store = newStore(
      getMockMMDashboardWrapper('Market Movers'),
      fakeBackend({ dagCompute: { computeStream } }).dagCompute,
      fakeDagboardResults()
    );
    const { nodesById, edges } = store.getState();
    const opened = store
      .getState()
      .computeFirstValues(toDag(nodesById, edges), {});
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0]!.send(
      { computationUuid: 'c-1' },
      RESULTS_OF_24,
      { results: { id: 19 } },
      { results: { id: 28 } }
    );
    calls[0]!.end();
    await opened;
    expect(store.getState().resultsByNodeId[28]).toBeDefined();

    // As FunctionRefresher ticks for node 19
    store.getState().refreshOnTick(19);
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    const { req } = calls[1]!;
    expect(req.subdagRoots).toEqual([19]);
    expect(req.knownComputationUuid).toBe('c-1');
    // 19 keeps its wired input from 24, and what feeds 24
    expect(req.dag?.arcs).toContainEqual({
      source: { nodeId: 24, slotKey: '' },
      target: { nodeId: 19, slotKey: 'ids' },
    });
    expect(req.dag?.nodes?.[19]?.function?.inputs?.map((i) => i.name)).toEqual(
      ['ids', 'start_date', 'end_date']
    );
    expect(Object.keys(req.dag?.nodes ?? {})).toEqual(
      expect.arrayContaining(['1', '6', '18', '22', '23', '24', '29'])
    );

    calls[1]!.send({ computationUuid: 'c-2' }, { results: { id: 19 } });
    calls[1]!.end();
    await vi.waitFor(() =>
      expect(store.getState().run).toMatchObject({
        computationUuid: 'c-2',
        outcome: 'done',
      })
    );
    // 28, which the refresh left out, is read again when shown, not kept from before
    expect(store.getState().resultsByNodeId[28]).toBeUndefined();
    expect(store.getState().resultsByNodeId[19]).toBeDefined();
    expect(store.getState().resultsByNodeId[24]).toBeDefined();
  });
});

describe('a first run from a snapshot', () => {
  const named = (value: string[]) => ({
    items: [
      toWireTypesNamedValue({
        name: '',
        container: 'array',
        type: 'str',
        value,
      }),
    ],
  });
  // Node 24's results, node 18 with none, and a node the dagboard doesn't have
  const SNAPSHOT = {
    results: [
      { id: 24, results: named(['OLD']) },
      { id: 18 },
      { id: 999, results: named(['GONE']) },
    ],
  };

  test("shows the snapshot's values before the stream yields, with no loaders, then each node's results", async () => {
    const { store, calls } = streamingStore();
    const { nodesById, edges } = store.getState();
    const opened = store
      .getState()
      .computeFirstValues(toDag(nodesById, edges), {}, SNAPSHOT);

    expect(calls).toHaveLength(1);
    expect(store.getState().snapshotShown).toBe(true);
    expect(store.getState().computeStatus).toBe('computing');
    expect(store.getState().resultsByNodeId[24]?.values[0]?.value).toEqual([
      'OLD',
    ]);
    expect(store.getState().resultsByNodeId[18]).toEqual({
      error: undefined,
      logs: undefined,
      values: [],
    });
    expect(store.getState().resultsByNodeId[999]).toBeUndefined();
    expect(store.getState().nodeRunStates[24]).toBe('queued');
    expect(store.getState().nodeLoadingStates[24]).toBe('re-loading');

    calls[0]!.send(RESULTS_OF_24);
    await vi.waitFor(() =>
      expect(store.getState().resultsByNodeId[24]?.values[0]?.value).toEqual([
        'AAPL',
      ])
    );
    // a node that fails in the run shows its error
    calls[0]!.send({
      results: { id: 18, error: { code: 'COMPUTATION_ERROR', message: 'no' } },
    });
    calls[0]!.end();
    await opened;
    expect(store.getState().nodeRunStates[18]).toBe('failed');
    expect(store.getState().resultsByNodeId[18]?.error).toMatchObject({
      code: 'COMPUTATION_ERROR',
      msg: 'no',
    });
    expect(store.getState().computeStatus).toBe('computed');
  });

  test('without a snapshot, or with none of its nodes in the DAG, shows loaders as before', async () => {
    for (const snapshot of [
      undefined,
      null,
      { results: [SNAPSHOT.results[2]!] },
    ]) {
      const { store, calls } = streamingStore();
      const { nodesById, edges } = store.getState();
      const opened = store
        .getState()
        .computeFirstValues(toDag(nodesById, edges), {}, snapshot);

      expect(store.getState().snapshotShown).toBe(false);
      expect(store.getState().resultsByNodeId).toEqual({});
      expect(store.getState().nodeLoadingStates[24]).toBe('loading');
      calls[0]!.end();
      await opened;
    }
  });

  test("shows nothing of a snapshot whose values the DAG's slots can't read", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { store, calls } = streamingStore();
    const { nodesById, edges } = store.getState();
    const opened = store.getState().computeFirstValues(
      toDag(nodesById, edges),
      {},
      {
        results: [
          { id: 24, results: named(['OLD']) },
          { id: 18, inputs: { items: [{ name: 'no such input', value: { scalar: {} } }] } },
        ],
      }
    );

    expect(store.getState().snapshotShown).toBe(false);
    expect(store.getState().resultsByNodeId).toEqual({});
    calls[0]!.end();
    await opened;
  });
});

describe('updateInputWidgetValue', () => {
  test('streams the nodes that depend on the input through the DagCompute it was given', async () => {
    const { store, calls } = streamingStore();
    const { nodesById, edges } = store.getState();

    store.getState().updateInputWidgetValue(1, TICKERS);

    await vi.waitFor(() => expect(calls).toHaveLength(1));
    // with no computation yet, but in both editions, the input is the sub-DAG's root
    expect(calls[0]!.req).toEqual({
      dag: toDag(nodesById, edges, 1),
      outputFixtures: expect.objectContaining({
        '1': { items: TICKERS.map(toWireTypesNamedValue) },
      }),
      subdagRoots: [1],
    });
    // a loader on the nodes it computes, but not on the input itself
    expect(store.getState().nodeLoadingStates[23]).toBe('loading');
    expect(store.getState().nodeLoadingStates[1]).toBe('re-loading');

    calls[0]!.end();
    await vi.waitFor(() =>
      expect(store.getState().nodeLoadingStates[23]).toBe('idle')
    );
  });

  test('an input change queued during a run shows its value at once, and keeps it after Cancel, without computing', async () => {
    const { store, calls } = streamingStore();

    store.getState().forceDagRecompute();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    store.getState().updateInputWidgetValue(1, TICKERS);
    // the input shows it while its compute waits for the run to end
    expect(store.getState().widgetValuesById[1]).toEqual(TICKERS);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toHaveLength(1);

    store.getState().cancelRuns();
    await store.getState().whenIdle();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.getState().widgetValuesById[1]).toEqual(TICKERS);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.signal?.aborted).toBe(true);
  });

  test('changes of one input during a run compute only its last value, once the run ends', async () => {
    const { store, calls } = await openedStore();
    const other: NamedVariable[] = [
      { name: '', container: 'array', type: 'str', value: ['MSFT'] },
    ];

    store.getState().forceDagRecompute();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    store.getState().updateInputWidgetValue(1, other);
    store.getState().updateInputWidgetValue(1, TICKERS);
    expect(store.getState().widgetValuesById[1]).toEqual(TICKERS);

    calls[1]!.end();
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]!.req.subdagRoots).toEqual([1]);
    expect(calls[2]!.req.outputFixtures?.[1]?.items).toEqual(
      TICKERS.map(toWireTypesNamedValue)
    );
    calls[2]!.end();
    await store.getState().whenIdle();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toHaveLength(3);
  });
});

describe('a locked dagboard, from outside, that the user has yet to trust', () => {
  function lockedStore() {
    const { computeStream, calls } = fakeComputeStream();
    const save = vi.fn();
    const store = createDagboardStore(
      getMockMMDashboardWrapper('Market Movers'),
      defaultWidgetRegistry,
      save,
      true,
      false,
      [],
      vi.fn() as unknown as Parameters<typeof createDagboardStore>[6],
      fakeBackend({ dagCompute: { computeStream } }).dagCompute,
      undefined,
      true
    );
    return { store, calls, save };
  }

  test('runs nothing, and ends its first run at once, so #finished-computing appears', async () => {
    const { store, calls } = lockedStore();
    const { nodesById, edges } = store.getState();

    expect(store.getState().locked).toBe(true);
    await store.getState().computeFirstValues(toDag(nodesById, edges), {});
    expect(store.getState().computeStatus).toBe('computed');
    store.getState().forceDagRecompute();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toHaveLength(0);
  });

  test('keeps its inputs as they are, and saves nothing', async () => {
    const { store, calls, save } = lockedStore();
    const before = store.getState().widgetValuesById[1];

    store.getState().updateInputWidgetValue(1, TICKERS);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.getState().widgetValuesById[1]).toEqual(before);
    expect(calls).toHaveLength(0);

    await expect(store.getState().saveDashboard('mm', {})).rejects.toThrow(
      'saves nothing until you trust it'
    );
    expect(save).not.toHaveBeenCalled();
  });
});

describe('a save, which computes what has not run first', () => {
  // The Market Movers dagboard, whose saves resolve
  function savingStore() {
    const { computeStream, calls } = fakeComputeStream();
    const save = vi.fn(async () => undefined);
    const store = createDagboardStore(
      getMockMMDashboardWrapper('Market Movers'),
      defaultWidgetRegistry,
      save,
      true,
      false,
      [],
      vi.fn() as unknown as Parameters<typeof createDagboardStore>[6],
      fakeBackend({ dagCompute: { computeStream } }).dagCompute
    );
    return { store, calls, save };
  }

  // The Market Movers dagboard, opened with every node's results
  async function computedStore() {
    const { store, calls, save } = savingStore();
    const { nodesById, edges } = store.getState();
    const dag = toDag(nodesById, edges);
    const opened = store.getState().computeFirstValues(dag, {});
    calls[0]!.send(
      ...Object.keys(dag.nodes!).map((id) => ({
        results: { id: parseInt(id) },
      }))
    );
    calls[0]!.end();
    await opened;
    return { store, calls, save };
  }

  const nodeIdsOf = (dag: DAGJson | undefined) =>
    Object.keys(dag?.nodes ?? {})
      .map((id) => parseInt(id))
      .sort((a, b) => a - b);

  test('saves at once a dagboard whose last compute is current, and again with no change', async () => {
    const { store, calls, save } = await computedStore();

    await store.getState().saveDashboard('mm', {});
    await store.getState().saveDashboard('mm', {});

    expect(calls).toHaveLength(1);
    expect(save).toHaveBeenCalledTimes(2);
  });

  test('computes a brick added since, and saves once it has, after which a save computes nothing', async () => {
    const { store, calls, save } = await computedStore();
    const added = store
      .getState()
      .createNewNode(cloneDeep(store.getState().nodesById[24]!));

    const saved = store.getState().saveDashboard('mm', {});

    await vi.waitFor(() => expect(calls).toHaveLength(2));
    // the new brick alone, which nothing feeds
    expect(nodeIdsOf(calls[1]!.req.dag)).toEqual([added]);
    expect(store.getState().nodeLoadingStates[added]).toBe('loading');
    expect(save).not.toHaveBeenCalled();

    calls[1]!.send({
      results: {
        id: added,
        results: { items: TICKERS.map(toWireTypesNamedValue) },
      },
    });
    calls[1]!.end();
    await saved;
    expect(save).toHaveBeenCalledTimes(1);
    expect(store.getState().resultsByNodeId[added]?.values[0]?.value).toEqual([
      'AAPL',
    ]);

    await store.getState().saveDashboard('mm', {});
    expect(calls).toHaveLength(2);
    expect(save).toHaveBeenCalledTimes(2);
  });

  test('of a new dagboard, under another name or in another place, replaces none there unless the user chose to, and a save in place replaces the dagboard', async () => {
    const { store, save } = await computedStore();
    const overwrite = () =>
      (save.mock.calls as unknown as [{ disallowOverwrite?: boolean }][]).map(
        ([saved]) => saved.disallowOverwrite
      );

    await store.getState().saveDashboard('Market Movers', {});
    await store.getState().saveDashboard('Alpha', {});
    await store.getState().saveDashboard('Market Movers', { bucket: 'other' });
    await store.getState().saveDashboard('Alpha', {}, { replace: true });

    expect(overwrite()).toEqual([false, true, true, false]);
  });

  test('computes an edited brick again, with what depends on it and what computes it', async () => {
    const { store, calls } = await computedStore();
    const { nodesById, edges } = store.getState();
    const dag = toDag(nodesById, edges);

    store.getState().updateNode(24, { functionId: 'mq.other' });
    const saved = store.getState().saveDashboard('mm', {});

    await vi.waitFor(() => expect(calls).toHaveLength(2));
    const decided = withDescendants(dag, [24]);
    expect(nodeIdsOf(calls[1]!.req.dag)).toEqual(
      nodeIdsOf(
        computingDag(toDag(store.getState().nodesById, edges), [...decided])
      )
    );
    // 24 leads to 19, which computes too
    expect(decided.has(19)).toBe(true);
    calls[1]!.end();
    await saved;
  });

  test('computes every node of a dagboard that never computed', async () => {
    const { store, calls, save } = savingStore();

    const saved = store.getState().saveDashboard('mm', {});

    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const { nodesById, edges } = store.getState();
    expect(nodeIdsOf(calls[0]!.req.dag)).toEqual(
      nodeIdsOf(toDag(nodesById, edges))
    );
    calls[0]!.end();
    await saved;
    expect(save).toHaveBeenCalledTimes(1);
  });

  test('waits for the first compute in progress, and computes only what it left', async () => {
    const { store, calls, save } = savingStore();
    const { nodesById, edges } = store.getState();
    const dag = toDag(nodesById, edges);
    const opened = store.getState().computeFirstValues(dag, {});

    const saved = store.getState().saveDashboard('mm', {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toHaveLength(1);

    // every node but 24's results
    calls[0]!.send(
      ...Object.keys(dag.nodes!)
        .filter((id) => id !== '24')
        .map((id) => ({ results: { id: parseInt(id) } }))
    );
    calls[0]!.end();
    await opened;

    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(nodeIdsOf(calls[1]!.req.dag)).toEqual(
      nodeIdsOf(computingDag(dag, [...withDescendants(dag, [24])]))
    );
    calls[1]!.end();
    await saved;
    expect(save).toHaveBeenCalledTimes(1);
  });

  test('saves, keeping what did compute, when a brick fails or the compute does', async () => {
    const { store, calls, save } = await computedStore();
    const added = store
      .getState()
      .createNewNode(cloneDeep(store.getState().nodesById[24]!));

    const saved = store.getState().saveDashboard('mm', {});
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    calls[1]!.send({
      results: {
        id: added,
        error: { code: 'COMPUTATION_ERROR', message: 'no' },
      },
    });
    calls[1]!.end();
    await saved;
    expect(save).toHaveBeenCalledTimes(1);
    expect(store.getState().nodeRunStates[added]).toBe('failed');

    // a brick that failed ran: the next save computes nothing
    await store.getState().saveDashboard('mm', {});
    expect(calls).toHaveLength(2);

    store.getState().updateNode(added, { functionId: 'mq.other' });
    const savedAgain = store.getState().saveDashboard('mm', {});
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    calls[2]!.end(new Error('offline'));
    await savedAgain;
    expect(save).toHaveBeenCalledTimes(3);
  });

  // In the Market Movers dagboard, input 1 feeds brick 23, which leads to 22 and then 6
  type Stop = (store: DagboardStore, call: FakeStreamCall) => void;
  test.each<[string, Stop]>([
    ['cancelled', (store) => store.getState().cancelRuns()],
    ['failed', (_store, call) => call.end(new Error('offline'))],
  ])(
    'computes the bricks a run %s part way left below a brick it gave new results',
    async (_, stop) => {
      const { store, calls, save } = await computedStore();
      store.getState().updateNode(23, { functionId: 'mq.other' });

      store.getState().previewChanges();
      await vi.waitFor(() => expect(calls).toHaveLength(2));
      calls[1]!.send({ results: { id: 1 } }, { results: { id: 23 } });
      await vi.waitFor(() =>
        expect(store.getState().nodeRunStates[23]).toBe('done')
      );
      stop(store, calls[1]!);
      await vi.waitFor(() =>
        expect(store.getState().run?.outcome).toBeDefined()
      );
      expect(store.getState().nodeRunStates[22]).not.toBe('done');

      const saved = store.getState().saveDashboard('mm', {});
      await vi.waitFor(() => expect(calls).toHaveLength(3));
      const { nodesById, edges } = store.getState();
      const dag = toDag(nodesById, edges);
      const stale = [...withDescendants(dag, [23])].filter((id) => id !== 23);
      expect(nodeIdsOf(calls[2]!.req.dag)).toEqual(
        nodeIdsOf(computingDag(dag, stale))
      );
      expect(save).not.toHaveBeenCalled();
      calls[2]!.end();
      await saved;
      expect(save).toHaveBeenCalledTimes(1);
    }
  );

  test('saves at once after a run cancelled before it gave any results', async () => {
    const { store, calls, save } = await computedStore();

    store.getState().forceDagRecompute();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    store.getState().cancelRuns();
    await vi.waitFor(() =>
      expect(store.getState().run?.outcome).toBe('cancelled')
    );

    await store.getState().saveDashboard('mm', {});
    expect(calls).toHaveLength(2);
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe('deleting a tab or a panel, with the bricks in it', () => {
  // In the Market Movers dagboard, node 1 is an input widget and node 23 a brick
  function withBricksInATab() {
    const store = newStore();
    const { nodesById, createNewTab, createNewPanel, createNewNode, addEdge } =
      store.getState();
    const vizNode = Object.values(nodesById).find(
      (node) => node.type == 'vizWidget'
    )!;
    const tab = createNewTab();
    const panel = createNewPanel(tab);
    const panelInput = createNewNode(cloneDeep(nodesById[1]!), {
      outputPanelId: panel,
    });
    const tabInput = createNewNode(cloneDeep(nodesById[1]!), { tabId: tab });
    const viz = createNewNode(cloneDeep(vizNode), { outputPanelId: panel });
    addEdge({
      sourceNodeId: panelInput,
      sourceVariableName:
        store.getState().nodesById[panelInput]!.outputs[0]!.name,
      targetNodeId: 23,
      targetVariableName: nodesById[23]!.inputs[0]!.name,
    });
    store.getState().updateAlias('chart', viz, '');
    store.getState().updateAlias('pick', panelInput, 'x');
    return { store, tab, panel, panelInput, tabInput, viz };
  }

  // What is left of the nodes `nodeIds`: the nodes, values, wires, aliases and nodes of the DAG
  const leftOf = (store: ReturnType<typeof newStore>, nodeIds: number[]) => {
    const state = store.getState();
    return {
      nodes: nodeIds.filter((id) => state.nodesById[id] !== undefined),
      values: nodeIds.filter(
        (id) =>
          state.widgetValuesById[id] !== undefined ||
          state.valuesByNodeId[id] !== undefined
      ),
      edges: state.edges.filter(
        (edge) =>
          nodeIds.includes(edge.sourceNodeId) ||
          nodeIds.includes(edge.targetNodeId)
      ),
      aliases: Object.values(state.nodeAliases).filter((slot) =>
        nodeIds.includes(slot.nodeId)
      ),
      inDag: Object.keys(toDag(state.nodesById, state.edges).nodes ?? {})
        .map((id) => parseInt(id))
        .filter((id) => nodeIds.includes(id)),
    };
  };
  const nothing = { nodes: [], values: [], edges: [], aliases: [], inDag: [] };

  test("deleteTab takes its panels' inputs and charts and its own inputs, with their wires, values and aliases", () => {
    const { store, tab, panel, panelInput, tabInput, viz } = withBricksInATab();
    const others = Object.keys(store.getState().nodesById).length - 3;
    // What the delete confirmations count
    const { outputPanelIds } = store.getState().tabsById[tab]!;
    expect(bricksPlacedIn(store.getState(), outputPanelIds, tab).sort()).toEqual(
      [panelInput, tabInput, viz].sort()
    );
    expect(bricksPlacedIn(store.getState(), [panel])).toHaveLength(2);

    store.getState().deleteTab(tab);
    expect(leftOf(store, [panelInput, tabInput, viz])).toEqual(nothing);
    expect(store.getState().tabsById[tab]).toBeUndefined();
    expect(store.getState().outputPanelsById[panel]).toBeUndefined();
    expect(Object.keys(store.getState().nodesById)).toHaveLength(others);
    expect(store.getState().nodesById[23]).toBeDefined();
  });

  test("deletePanel takes its inputs and charts, and leaves the tab's own inputs", () => {
    const { store, tab, panel, panelInput, tabInput, viz } = withBricksInATab();
    store.getState().deletePanel(panel);
    expect(leftOf(store, [panelInput, viz])).toEqual(nothing);
    expect(store.getState().nodesById[tabInput]).toBeDefined();
    expect(store.getState().tabsById[tab]!.inputWidgetIds).toEqual([tabInput]);
    expect(store.getState().tabsById[tab]!.outputPanelIds).not.toContain(panel);
  });

  test('removeNode takes an input whose tab or panel is gone already, as a dagboard saved so has', () => {
    const { store, tab, panel, panelInput, tabInput } = withBricksInATab();
    // As the deletes left them before
    store.setState((state) => {
      delete state.outputPanelsById[panel];
      delete state.tabsById[tab];
      state.dashboard.tabIds = state.dashboard.tabIds.filter((id) => id != tab);
    });
    expect(() => store.getState().removeNode(panelInput)).not.toThrow();
    expect(() => store.getState().removeNode(tabInput)).not.toThrow();
    expect(leftOf(store, [panelInput, tabInput])).toEqual(nothing);
  });

  test('deleteTab also takes an input that says it is in the tab without being in its list', () => {
    const { store, tab, tabInput } = withBricksInATab();
    store.setState((state) => {
      state.tabsById[tab]!.inputWidgetIds = [];
    });
    store.getState().deleteTab(tab);
    expect(store.getState().nodesById[tabInput]).toBeUndefined();
  });
});

describe('a Viz Brick added to a tab with no panels', () => {
  // The active tab with its panels deleted, and a Viz Brick of the Market Movers dagboard
  function withATabWithNoPanels() {
    const store = newStore();
    const { activeTabId, tabsById, nodesById } = store.getState();
    for (const panelId of [...tabsById[activeTabId]!.outputPanelIds]) {
      store.getState().deletePanel(panelId);
    }
    expect(store.getState().tabsById[activeTabId]!.outputPanelIds).toEqual([]);
    const vizNode = Object.values(nodesById).find(
      (node) => node.type == 'vizWidget'
    )!;
    return { store, tab: activeTabId, vizNode };
  }

  test.each([
    ['no placement', undefined],
    ['a place in the graph', { graph: { x: 10, y: 20 } }],
  ])('goes in a new panel of the tab, with %s', (_, placement) => {
    const { store, tab, vizNode } = withATabWithNoPanels();
    const id = store.getState().createNewNode(cloneDeep(vizNode), placement);
    const state = store.getState();
    expect(state.nodesById[id]).toBeDefined();
    const panels = state.tabsById[tab]!.outputPanelIds;
    expect(panels).toHaveLength(1);
    expect(state.outputPanelsById[panels[0]!]!.vizWidgetIds).toEqual([id]);
  });

  test("still goes in the tab's first panel when it has one", () => {
    const store = newStore();
    const { activeTabId, tabsById, nodesById } = store.getState();
    const first = tabsById[activeTabId]!.outputPanelIds[0]!;
    const panelCount = tabsById[activeTabId]!.outputPanelIds.length;
    const vizNode = Object.values(nodesById).find(
      (node) => node.type == 'vizWidget'
    )!;
    const id = store.getState().createNewNode(cloneDeep(vizNode));
    const state = store.getState();
    expect(state.tabsById[activeTabId]!.outputPanelIds).toHaveLength(
      panelCount
    );
    expect(state.outputPanelsById[first]!.vizWidgetIds).toContain(id);
  });
});

describe("an Input Brick's place, after its type is switched", () => {
  // In the Market Movers dagboard, node 1 is an input widget
  function withAPanelInput() {
    const store = newStore();
    const { nodesById, createNewTab, createNewPanel, createNewNode } =
      store.getState();
    const tab = createNewTab();
    const panel = createNewPanel(tab);
    const input = createNewNode(cloneDeep(nodesById[1]!), {
      outputPanelId: panel,
    });
    return { store, tab, panel, input };
  }

  // Every list that places the input `id`
  const listsHolding = (store: ReturnType<typeof newStore>, id: number) => {
    const state = store.getState();
    return [
      ...(state.dashboard.inputWidgetIds.includes(id) ? ['dashboard'] : []),
      ...Object.entries(state.tabsById)
        .filter(([, tab]) => tab.inputWidgetIds.includes(id))
        .map(([tabId]) => `tab ${tabId}`),
      ...Object.entries(state.outputPanelsById)
        .filter(([, panel]) => panel.inputWidgetIds.includes(id))
        .map(([panelId]) => `panel ${panelId}`),
    ];
  };

  test('an edit that names another place keeps it in its panel, and removing it leaves no list holding it', () => {
    const { store, panel, input } = withAPanelInput();
    const node = store.getState().nodesById[input]!;
    if (node.type != 'inpWidget') throw new Error('not an input');
    // As the type switch built it before
    store.getState().updateNode(input, {
      ...node,
      subType: 'float',
      location: { level: 'dashboard' },
    });
    expect(store.getState().nodesById[input]).toMatchObject({
      subType: 'float',
      location: { level: 'output-panel', outputPanelId: panel },
    });
    store.getState().removeNode(input);
    expect(listsHolding(store, input)).toEqual([]);
  });

  test('removing an input whose location went out of step with the lists takes it out of them all', () => {
    const { store, input } = withAPanelInput();
    store.setState((state) => {
      const node = state.nodesById[input]!;
      if (node.type == 'inpWidget') node.location = { level: 'dashboard' };
    });
    store.getState().removeNode(input);
    expect(listsHolding(store, input)).toEqual([]);
  });

  test('dragging such an input places it once, where it is dropped', () => {
    const { store, tab, input } = withAPanelInput();
    store.setState((state) => {
      const node = state.nodesById[input]!;
      if (node.type == 'inpWidget') node.location = { level: 'dashboard' };
    });
    store.getState().putInputWidgetOnEnd(input, { level: 'tab', tabId: tab });
    expect(listsHolding(store, input)).toEqual([`tab ${tab}`]);

    store.setState((state) => {
      const node = state.nodesById[input]!;
      if (node.type == 'inpWidget') node.location = { level: 'dashboard' };
    });
    store.getState().putInputWidgetBefore(input, 1);
    expect(listsHolding(store, input)).toEqual(['dashboard']);
    expect(
      store.getState().dashboard.inputWidgetIds.filter((id) => id == input)
    ).toHaveLength(1);
  });
});

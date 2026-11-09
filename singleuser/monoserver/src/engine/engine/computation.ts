// One computation of a DAG: its scope, the nodes that fail or are skipped, and the scheduler
// that runs the rest, yielding each node's results as the node finishes.

import { create } from '@bufbuild/protobuf';
import { InputSpecSchema, type ComputeRequest, type DAG, type FunctionNode, type InputSpec, type NodeResults, type Vertex } from '@microquant/contracts/shared/dag';
import type { FunctionMetadata } from '@microquant/contracts/shared/faasd';
import { NodeErr } from '../errors.ts';
import { adjacencyStructure, findAncestors, findDescendants, intArcs, type AdjacencyStructure } from '../graph.ts';
import { nodeInputs, type IncomingArcs } from '../inputs.ts';
import { toSlots, toValueMap, type Slots } from '../slots.ts';
import { hasNodes, nodeIds, nodeOf, validateDag } from '../validate.ts';
import type { FunctionExecutor } from './executor.ts';
import { processOutputFixtures } from './output-fixtures.ts';
import { errorResults, nodeResults } from './results.ts';
import { computeFunction } from './run-brick.ts';
import { FAILED, findUnblockedNodes, PROCESSING, READY, SUCCESS, type NodeStatus } from './status.ts';

export class Computation {
  private readonly executor: FunctionExecutor;
  private readonly optimistic: boolean;
  private readonly parallelization: number;
  // Aborted when the computation ends, however it ends, so no brick outlives it
  private readonly controller = new AbortController();
  private readonly status = new Map<number, NodeStatus>();
  // Output fixtures, then the results of computed nodes.
  private readonly results = new Map<number, Slots | undefined>();
  private readonly incoming: IncomingArcs = new Map();
  private dag: DAG | undefined;
  private graph: AdjacencyStructure = { children: new Map(), parents: new Map(), islands: new Set() };

  constructor(executor: FunctionExecutor, optimistic: boolean, parallelization: number) {
    this.executor = executor;
    this.optimistic = optimistic;
    this.parallelization = parallelization;
  }

  async *run(req: ComputeRequest, signal?: AbortSignal): AsyncGenerator<NodeResults> {
    const abort = (): void => this.controller.abort(signal?.reason);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      signal?.throwIfAborted();
      yield* this.computeDag(req);
    } finally {
      signal?.removeEventListener('abort', abort);
      this.controller.abort();
    }
  }

  private get signal(): AbortSignal {
    return this.controller.signal;
  }

  private async *computeDag(req: ComputeRequest): AsyncGenerator<NodeResults> {
    if (!hasNodes(req.dag)) {
      return;
    }
    const dag = req.dag;
    this.dag = dag;
    const bad = validateDag(dag, this.optimistic);
    const nodes = nodeIds(dag);
    this.graph = adjacencyStructure(intArcs(dag.arcs), nodes);
    // An arc without a target reads as node 0, slot "".
    for (const arc of dag.arcs) {
      const target = arc.target?.nodeId ?? 0;
      const slots = this.incoming.get(target) ?? new Map<string, Vertex | undefined>();
      this.incoming.set(target, slots.set(arc.target?.slotKey ?? '', arc.source));
    }

    // Scope: the output nodes, all nodes by default, and their ancestors. Only they are in the
    // status map, and nodes outside it never run.
    let outputNodes = req.outputNodes;
    if (outputNodes.length === 0) {
      outputNodes = nodes;
    } else {
      for (const nid of outputNodes.filter((n) => nodeOf(dag, n) === undefined)) {
        bad.set(nid, new NodeErr('MISSING_NODE', 'Missing output node').wire);
      }
    }
    for (const nid of [...findAncestors(this.graph.parents, outputNodes), ...outputNodes]) {
      this.status.set(nid, READY);
    }

    // What the bricks in scope import, fetched while the first ones run
    this.executor.prefetch?.([...new Set([...this.status.keys()].flatMap((nid) => {
      const union = nodeOf(dag, nid)?.union;
      return union?.case === 'function' ? [union.value.functionId] : [];
    }))]);

    for (const [nid, err] of processOutputFixtures(dag, req.outputFixtures, this.results, this.optimistic)) {
      if (!bad.has(nid)) {
        bad.set(nid, err);
      }
    }
    for (const [nid, err] of bad) {
      yield errorResults(nid, err);
    }
    yield* this.failNodes([...bad.keys()]);
    yield* this.skipIslands(dag);
    yield* this.schedule();
  }

  // Fails the given nodes and gives their descendants in the scope a PARENT_ERROR.
  private *failNodes(failed: number[]): Generator<NodeResults> {
    const failedSet = new Set(failed);
    for (const nid of findDescendants(this.graph.children, failed)) {
      if (!failedSet.has(nid) && this.status.get(nid) === READY) {
        yield errorResults(nid, new NodeErr('PARENT_ERROR').wire);
        this.status.set(nid, FAILED);
      }
    }
    for (const nid of failed) {
      this.status.set(nid, FAILED);
    }
  }

  // Nodes in the scope without arcs or input fixtures are not computed: they return their
  // output fixtures, if any, and no inputs.
  private *skipIslands(dag: DAG): Generator<NodeResults> {
    for (const nid of this.graph.islands) {
      const union = nodeOf(dag, nid)?.union;
      const inputs = union?.case === undefined ? [] : union.value.inputs;
      if (this.status.get(nid) !== READY || inputs.some((i) => i.spec?.fixture !== undefined)) {
        continue;
      }
      this.status.set(nid, SUCCESS);
      yield nodeResults(nid, toValueMap(this.results.get(nid)), undefined);
    }
  }

  private async *schedule(): AsyncGenerator<NodeResults> {
    this.signal.throwIfAborted();
    const aborted = new Promise<never>((_, reject) => {
      this.signal.addEventListener('abort', () => reject(this.signal.reason), { once: true });
    });
    aborted.catch(() => {});
    const queue: number[] = [];
    const assign = (candidates: number[]): void => {
      for (const nid of findUnblockedNodes(this.status, candidates, this.graph.parents)) {
        this.status.set(nid, PROCESSING);
        queue.push(nid);
      }
    };
    assign([]);
    const running = new Map<number, Promise<NodeResults>>();
    const start = (): void => {
      while (queue.length > 0 && running.size < this.parallelization) {
        const nid = queue.shift()!;
        running.set(nid, this.computeNode(nid));
      }
    };
    start();
    while (running.size > 0) {
      const nr = await Promise.race([...running.values(), aborted]);
      running.delete(nr.id);
      let failed: NodeResults[] = [];
      if (nr.output.case === 'error') {
        failed = [...this.failNodes([nr.id])];
      } else {
        this.results.set(nr.id, toSlots(nr.output.value));
        this.status.set(nr.id, SUCCESS);
        assign(this.graph.children.get(nr.id) ?? []);
      }
      // Start the next nodes before handing over this result, so a slow reader doesn't
      // hold them up.
      start();
      yield nr;
      yield* failed;
    }
  }

  private async computeNode(nid: number): Promise<NodeResults> {
    const union = nodeOf(this.dag!, nid)?.union;
    const specs = new Map<string, InputSpec | undefined>();
    switch (union?.case) {
      case 'function': {
        // A function's slot types and defaults come from its brick, its fixtures from the
        // node. Without metadata the brick runs with no inputs.
        const dagSpecs = new Map(union.value.inputs.map((i) => [i.name, i.spec]));
        for (const i of (await this.metadata(union.value))?.inputs ?? []) {
          specs.set(i.name, create(InputSpecSchema, { dataType: i.spec?.dataType, defaultValue: i.spec?.defaultValue, fixture: dagSpecs.get(i.name)?.fixture }));
        }
        break;
      }
      case 'widget':
      case 'passthrough':
        for (const i of union.value.inputs) {
          specs.set(i.name, i.spec);
        }
        break;
      default:
        return errorResults(nid, new NodeErr('INVALID_DAG_NODE').wire);
    }

    const resolved = nodeInputs(nid, specs, this.incoming, this.results, this.optimistic);
    if ('error' in resolved) {
      return errorResults(nid, resolved.error.wire);
    }
    const inputs = toValueMap(resolved.inputs);
    const fixture = this.results.has(nid) ? toValueMap(this.results.get(nid)) : undefined;
    switch (union.case) {
      case 'function': {
        if (fixture !== undefined) {
          return nodeResults(nid, fixture, inputs);
        }
        const out = await computeFunction(this.executor, this.signal, union.value, inputs);
        // Error results don't carry the inputs.
        return 'error' in out ? errorResults(nid, out.error, out.logs) : nodeResults(nid, out.outputs, inputs, out.logs);
      }
      case 'widget':
        return nodeResults(nid, fixture, inputs);
      case 'passthrough':
        // A passthrough node returns its fixture or its inputs, and no inputs.
        return nodeResults(nid, fixture ?? inputs, undefined);
    }
  }

  private async metadata(fn: FunctionNode): Promise<FunctionMetadata | undefined> {
    try {
      return await this.executor.metadata(fn.functionId, this.signal);
    } catch {
      return undefined;
    }
  }
}

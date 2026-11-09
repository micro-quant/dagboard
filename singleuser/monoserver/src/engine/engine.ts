// The DAG engine, from dagger's Engine (dagengine/engine.go and compute.go). Results are
// yielded as each node finishes. Its parts are in engine/, and this module re-exports what
// the rest of the package imports of them.

import { create } from '@bufbuild/protobuf';
import { CyclesSchema, type ComputeRequest, type Cycles, type DAG, type NodeResults } from '@microquant/contracts/shared/dag';
import { findCycles as cyclesOf, intArcs } from './graph.ts';
import { validateDag, type BadNodeMap } from './validate.ts';
import { Computation } from './engine/computation.ts';
import type { FunctionExecutor } from './engine/executor.ts';

export type { FunctionExecutor } from './engine/executor.ts';
export { DEFAULT_TIMEOUT_MILLISECONDS } from './engine/run-brick.ts';
export { findUnblockedNodes, READY, SUCCESS, type NodeStatus } from './engine/status.ts';

export interface EngineOptions {
  executor: FunctionExecutor;
  // Lets unknown and cross-kind slot types through, as dagger does by default.
  optimistic?: boolean;
  // How many nodes run at once. With 1, the default, nodes start in ascending id order and
  // the results come in the same order on every run: the deterministic order for tests.
  parallelization?: number;
}

export class Engine {
  private readonly executor: FunctionExecutor;
  private readonly optimistic: boolean;
  private readonly parallelization: number;

  constructor(options: EngineOptions) {
    this.executor = options.executor;
    this.optimistic = options.optimistic ?? true;
    this.parallelization = Math.max(options.parallelization ?? 1, 1);
  }

  // The DAG's bad nodes, with an error for each
  validate(dag: DAG): BadNodeMap {
    return validateDag(dag, this.optimistic);
  }

  // Computes the request's DAG, and yields each node's results as the node finishes. Errors
  // are also yielded for node ids the DAG lacks, so there can be more results than nodes.
  // Aborting the signal, or leaving the iteration early, stops scheduling and aborts the
  // signal the running bricks got; an abort rejects the iteration with the signal's reason.
  compute(req: ComputeRequest, signal?: AbortSignal): AsyncGenerator<NodeResults> {
    return new Computation(this.executor, this.optimistic, this.parallelization).run(req, signal);
  }
}

// The DAG's cycles
export function findCycles(dag: DAG): Cycles {
  return create(CyclesSchema, { items: cyclesOf(intArcs(dag.arcs)).map((items) => ({ items })) });
}

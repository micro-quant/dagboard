// Sample values for the contract tests, in the gateway's JSON.

import { Code, RpcError, type RpcStatus } from '@microquant/contracts/rpc';
import type { ComputeRequestJson, DAGJson, NodeResultsJson } from '@microquant/contracts/shared/dag';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import type { ValueMapJson } from '@microquant/contracts/shared/wire_types';
import { expect } from 'vitest';
import { httpStatusFromCode, statusOfRejection } from '../errors.ts';

export const floats = (name: string, value: number): ValueMapJson => ({ items: [{ name, value: { scalar: { float: value } } }] });

/** Two bricks, the second computing on the first's output. */
export const DAG: DAGJson = {
  nodes: {
    '1': { function: { functionId: '_private/one', inputs: [], outputs: [{ name: '', spec: { dataType: { scalar: 'FLOAT' } } }] } },
    '2': {
      function: {
        functionId: '_private/double',
        inputs: [{ name: 'x', spec: { dataType: { scalar: 'FLOAT' } } }],
        outputs: [{ name: '', spec: { dataType: { scalar: 'FLOAT' } } }],
      },
    },
  },
  arcs: [{ source: { nodeId: 1, slotKey: '' }, target: { nodeId: 2, slotKey: 'x' } }],
};

export const COMPUTE_REQUEST: ComputeRequestJson = { dag: DAG, outputFixtures: { '1': floats('', 21) } };

export const nodeResults = (id: number, value: number): NodeResultsJson => ({ id, results: floats('', value), logs: [] });

/** A dagboard whose arc into node 3 and default values for node 3 refer to a node it no longer has. */
export const STALE_DAGBOARD: DagboardJson = {
  dag: { ...DAG, arcs: [...DAG.arcs!, { source: { nodeId: 2, slotKey: '' }, target: { nodeId: 3, slotKey: 'x' } }] },
  defaultValues: { '2': floats('', 1), '3': floats('', 2) },
  tabs: [{ name: 'Main' }],
};

/** STALE_DAGBOARD without them. */
export const CLEAN_DAGBOARD: DagboardJson = { ...STALE_DAGBOARD, dag: DAG, defaultValues: { '2': floats('', 1) } };

export const SEARCH_METADATA = { singleValue: { title: 'Doubling' }, multiValue: { tags: { items: ['demo', 'math'] } } };

/** A status with details, as a service fails a call. */
export const STATUS: RpcStatus = {
  code: Code.NOT_FOUND,
  message: 'object not found',
  details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'NOT_FOUND', domain: 'microquant.io', metadata: {} }],
};

export const failWith = (status: RpcStatus) => (): never => {
  throw new RpcError(status.code, status.message, status.details);
};

/** Checks that a port's call rejected as the gateway's client rejects, with `status`. */
export async function expectRejection(call: Promise<unknown>, status: RpcStatus): Promise<void> {
  const reason = await call.then(
    () => expect.unreachable('the call should have failed'),
    (e: unknown) => e,
  );
  expect(reason).toBeInstanceOf(Response);
  const response = reason as Response & { error?: unknown };
  expect(response.status).toBe(httpStatusFromCode(status.code));
  expect(await response.clone().json()).toEqual(status);
  expect(response.error).toEqual(status);
  expect(await statusOfRejection(reason)).toEqual(status);
}

/** The gRPC code a port's call rejected with, as statusOfRejection reads it. A call that resolves fails the test. */
export const rejectionCode = (call: Promise<unknown>): Promise<number | undefined> =>
  call.then(
    () => expect.unreachable('the call should have failed'),
    async (reason: unknown) => (await statusOfRejection(reason))?.code,
  );

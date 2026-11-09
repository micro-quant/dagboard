// A sample computed as the app's first run computes it: its DAG validated, then computed
// with its dagboard's defaultValues as output fixtures, on a monoserver such as
// @microquant/monoserver/node's Pyodide harness. Its results aren't compared with anything: a
// sample computes when no node fails.

import { fromJson, type JsonValue } from '@bufbuild/protobuf';
import type { Client } from '@microquant/contracts/rpc';
import { BadNodesSchema, DagResultsSchema } from '@microquant/contracts/shared/dag';
import type { LibrarySample } from './samples.ts';

/**
 * Why the sample doesn't compute, one line each: the nodes the monoserver's DAG validation refuses,
 * or, when it refuses none, the nodes whose compute fails. None when it computes.
 */
export async function computeProblems(client: Client, sample: LibrarySample): Promise<string[]> {
  const { dag, defaultValues } = sample.dagboard;
  const bad = fromJson(BadNodesSchema, (await client.unary('mq.dag.DagService/Validate', (dag ?? {}) as JsonValue)) as JsonValue, { ignoreUnknownFields: true });
  const refused = Object.entries(bad.items).map(([id, error]) => `"${sample.id}", node ${id} is refused: ${error.code} ${error.message}`);
  if (refused.length > 0) return refused;
  const answer = await client.unary('mq.dag.DagService/Compute', { dag: dag ?? {}, outputFixtures: defaultValues ?? {} } as JsonValue);
  const results = fromJson(DagResultsSchema, answer as JsonValue, { ignoreUnknownFields: true });
  return results.results
    .flatMap(({ id, output }) => (output.case === 'error' ? [`"${sample.id}", node ${id} fails: ${output.value.code} ${output.value.message}`] : []))
    .sort();
}

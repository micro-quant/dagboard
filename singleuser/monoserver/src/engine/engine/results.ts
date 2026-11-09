// The results a computation yields for a node.

import { create } from '@bufbuild/protobuf';
import { NodeResultsSchema, type NodeLogEntry, type NodeResults } from '@microquant/contracts/shared/dag';
import { ValueMapSchema, type Error as WireError, type ValueMap } from '@microquant/contracts/shared/wire_types';

// Results always have a value map, empty when the node has none, as dagger's do once encoded.
export function nodeResults(id: number, results: ValueMap | undefined, inputs: ValueMap | undefined, logs: NodeLogEntry[] = []): NodeResults {
  return create(NodeResultsSchema, { id, inputs, output: { case: 'results', value: results ?? create(ValueMapSchema) }, logs });
}

export function errorResults(id: number, error: WireError, logs: NodeLogEntry[] = []): NodeResults {
  return create(NodeResultsSchema, { id, output: { case: 'error', value: error }, logs });
}

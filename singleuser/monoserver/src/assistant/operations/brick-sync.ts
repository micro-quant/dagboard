// The check of a dagboard's function nodes against their bricks that validate_dagboard,
// compute_dag and save_dagboard run on the filled dagboard: the editor's own check on open,
// outOfSyncNodes, so a dagboard the assistant saves opens with no node out of sync. Slots are
// compared in the API gateway's JSON, which emits what protojson leaves out, as the editor gets
// them, and as the library's checks compare a sample's nodes with their bricks.

import { create, toJson, type JsonValue } from '@bufbuild/protobuf';
import { DAGSchema, type DAG, type DAGJson } from '@microquant/contracts/shared/dag';
import { FunctionMetadataSchema, type FunctionMetadata, type FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import { DataTypeSchema, type DataType } from '@microquant/contracts/shared/type_system';
import { ErrorSchema, ValueSchema, type Error as WireError, type Value } from '@microquant/contracts/shared/wire_types';
import { dagFunctionNodes, outOfSyncNodes, type SlotChange } from '@microquant/model/dashboards/utils/brick-api';
import { toGatewayJson } from '../../protojson.ts';

/** The code of a node whose slots don't match its brick's. */
export const OUT_OF_SYNC = 'OUT_OF_SYNC';

/** A slot as a node or its brick gives it, for the message. */
interface Slot {
  name: string;
  dataType?: DataType;
  defaultValue?: Value;
}

/**
 * The function nodes of `dag` whose slots don't match their bricks' in `bricks`, the bricks'
 * metadata by function id, each with an error that names each slot that differs and says how to
 * fix it. A node whose brick isn't in `bricks` isn't checked: validation or the computation
 * reports it, as before.
 */
export function outOfSyncErrors(dag: DAG, bricks: ReadonlyMap<string, FunctionMetadata>): Map<number, WireError> {
  const metadata = Object.fromEntries([...bricks].map(([id, brick]) => [id, toGatewayJson(FunctionMetadataSchema, brick) as FunctionMetadataJson]));
  const nodes = Object.entries(dagFunctionNodes(toGatewayJson(DAGSchema, dag) as DAGJson)).filter(([, { functionId }]) => bricks.has(functionId));
  const errors = new Map<number, WireError>();
  for (const [id, sync] of Object.entries(outOfSyncNodes(Object.fromEntries(nodes), metadata))) {
    const node = dag.nodes[Number(id)]?.union;
    const brick = bricks.get(sync.functionId);
    if (sync.kind !== 'changed' || node?.case !== 'function' || brick === undefined) continue;
    const inputs = (slots: typeof node.value.inputs): Slot[] => slots.map(({ name, spec }) => ({ name, dataType: spec?.dataType, defaultValue: spec?.defaultValue }));
    const changes = [
      ...sync.changes.inputs.map((change) => changeText('input', change, inputs(node.value.inputs), inputs(brick.inputs))),
      ...sync.changes.outputs.map((change) => changeText('output', change, node.value.outputs.map(({ name, spec }) => ({ name, dataType: spec?.dataType })), brick.outputs)),
    ];
    errors.set(Number(id), create(ErrorSchema, {
      code: OUT_OF_SYNC,
      message: `node ${id}'s slots don't match its brick's: ${changes.join('; ')}. Leave out its slots' dataType and defaultValue, and the engine takes the brick's, with every slot in the brick's order; name only slots the brick has`,
    }));
  }
  return errors;
}

// A slot that differs, as `node`'s slots and its brick's give it
function changeText(side: 'input' | 'output', { name, kind }: SlotChange, node: readonly Slot[], brick: readonly Slot[]): string {
  const slot = `${side} ${JSON.stringify(name)}`;
  const given = node.find((s) => s.name === name);
  const its = brick.find((s) => s.name === name);
  switch (kind) {
    case 'added':
      return `the brick has ${slot}, which the node lacks`;
    case 'removed':
      return `the brick has no ${slot}`;
    case 'retyped':
      return `${slot} has the data type ${dataTypeText(given?.dataType)}, and the brick's is ${dataTypeText(its?.dataType)}`;
    case 'default':
      return `${slot} has the defaultValue ${valueText(given?.defaultValue)}, and the brick's is ${valueText(its?.defaultValue)}`;
    case 'moved':
      return `${slot} isn't in the brick's order`;
  }
}

const dataTypeText = (dataType: DataType | undefined): string => (dataType === undefined ? 'none' : JSON.stringify(toJson(DataTypeSchema, dataType) as JsonValue));
const valueText = (value: Value | undefined): string => (value === undefined ? 'none' : JSON.stringify(toJson(ValueSchema, value) as JsonValue));

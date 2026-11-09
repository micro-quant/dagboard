// How a store keeps a brick: as a FunctionInfo object, under the type faasd-central's store,
// sos, keeps it under, and how the registry reads one back.

import { clone, type JsonObject } from '@bufbuild/protobuf';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { FunctionInfoSchema, FunctionMetadataSchema, type FunctionInfo, type FunctionMetadata } from '@microquant/contracts/shared/faasd';
import { messageOf } from '../errors.ts';
import { fromGatewayJson, toGatewayJson } from '../protojson.ts';
import type { ObjectStore } from '../store/object-store.ts';

/** The object type temporary bricks are stored as, as faasd-central stores them in sos. */
export const FUNCTION_INFO = 'mq.faasd.FunctionInfo';

/** The object a store keeps a brick's FunctionInfo as, with its type. */
export const functionInfoObject = (info: FunctionInfo): JsonObject =>
  ({ '@type': FUNCTION_INFO, ...(toGatewayJson(FunctionInfoSchema, info) as JsonObject) });

// A brick a store keeps, by its name there
export async function storedInfo(store: ObjectStore, name: string, functionId: string): Promise<FunctionInfo> {
  let object: JsonObject | null;
  try {
    object = (await store.get(FUNCTION_INFO, name)).object;
  } catch (err) {
    throw wrapped(err, 'could not retrieve FunctionInfo from store');
  }
  const info = functionInfo(object);
  if (info === undefined) {
    throw new RpcError(Code.INTERNAL, `could not retrieve FunctionInfo from store: ${functionId} isn't a FunctionInfo`);
  }
  return info;
}

// A stored FunctionInfo, or undefined when the object is something else
export function functionInfo(object: JsonObject | null): FunctionInfo | undefined {
  const { '@type': typeUrl, ...fields } = object ?? {};
  if (typeof typeUrl !== 'string' || typeUrl.slice(typeUrl.lastIndexOf('/') + 1) !== FUNCTION_INFO) {
    return undefined;
  }
  return fromGatewayJson(FunctionInfoSchema, fields);
}

// As faasd-central lists metadata (registry.go:functionMetadataWithoutFixtures)
export function withoutFixtures(metadata: FunctionMetadata): FunctionMetadata {
  const copy = clone(FunctionMetadataSchema, metadata);
  for (const input of copy.inputs) {
    if (input.spec !== undefined) {
      input.spec.fixture = undefined;
    }
  }
  return copy;
}

// faasd-central wraps the store's error and keeps its code
const wrapped = (err: unknown, context: string): RpcError =>
  new RpcError(err instanceof RpcError ? err.code : Code.INTERNAL, `${context}: ${messageOf(err)}`);

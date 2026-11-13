// Objects as the store keeps them: a google.protobuf.Any in the gateway's JSON, the message's
// fields next to its type URL in "@type", as grpc-gateway reads and writes one.

import { createRegistry, type JsonObject, type JsonValue, type Registry } from '@bufbuild/protobuf';
import { file_google_protobuf_struct, file_google_protobuf_wrappers } from '@bufbuild/protobuf/wkt';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { file_dag } from '@microquant/contracts/shared/dag';
import { file_dagboard } from '@microquant/contracts/shared/dagboard';
import { file_faasd } from '@microquant/contracts/shared/faasd';
import { file_runtime } from '@microquant/contracts/shared/runtime';
import { file_settings } from '@microquant/contracts/shared/settings';
import { file_type_system } from '@microquant/contracts/shared/type_system';
import { file_wire_types } from '@microquant/contracts/shared/wire_types';
import { isObject } from '../json.ts';
import { fromGatewayJson, toGatewayJson } from '../protojson.ts';
import { deterministicBinary } from './hash.ts';
import { messageOf } from '../errors.ts';

/**
 * The messages of the shared protos, which are the objects the single-user edition stores,
 * google.protobuf.Struct, for the edition's own records that no proto describes, such as where the
 * dagboards imported from outside came from, and google.protobuf.BytesValue, for the git
 * objects' blobs.
 */
export const SHARED_TYPES: Registry = createRegistry(
  file_dag, file_dagboard, file_faasd, file_runtime, file_settings, file_type_system, file_wire_types, file_google_protobuf_struct,
  file_google_protobuf_wrappers,
);

/** An object read from the gateway's JSON. */
export interface PackedObject {
  /** The Any's type URL, as the request wrote it. */
  typeUrl: string;
  /** The Any's value: the message in binary, as the gateway packs it. */
  value: Uint8Array;
  /** The object in the gateway's JSON, with unpopulated fields. */
  json: JsonObject;
}

/** Reads an Any from the gateway's JSON. Throws INVALID_ARGUMENT, as the gateway does, when it can't. */
export function readAny(json: JsonValue | undefined, registry: Registry = SHARED_TYPES): PackedObject {
  if (!isObject(json)) {
    throw new RpcError(Code.INVALID_ARGUMENT, 'an object must be a JSON object with an "@type"');
  }
  const { '@type': typeUrl, ...fields } = json;
  if (typeof typeUrl !== 'string' || typeUrl === '') {
    throw new RpcError(Code.INVALID_ARGUMENT, 'an object needs an "@type"');
  }
  const schema = registry.getMessage(typeUrl.slice(typeUrl.lastIndexOf('/') + 1));
  if (schema === undefined) {
    throw new RpcError(Code.INVALID_ARGUMENT, `unable to resolve "${typeUrl}": not a type this edition stores`);
  }
  // A wrapper's JSON is its value alone, which an Any's JSON holds in "value", as protojson writes it
  const wrapper = schema.file.name === 'google/protobuf/wrappers';
  let message;
  try {
    message = fromGatewayJson(schema, wrapper ? (fields.value ?? null) : fields);
  } catch (err) {
    throw new RpcError(Code.INVALID_ARGUMENT, messageOf(err));
  }
  const written = toGatewayJson(schema, message);
  return {
    typeUrl,
    value: deterministicBinary(schema, message),
    json: { '@type': typeUrl, ...(wrapper ? { value: written } : (written as JsonObject)) },
  };
}

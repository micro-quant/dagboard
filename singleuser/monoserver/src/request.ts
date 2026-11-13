// Reads a request body in the gateway's JSON for a message that has no generated type here,
// because its proto is enterprise, such as sos's ObjectSaveRequest. As protojson
// reads one, a field may go by its proto name or its JSON name, null stands for the default,
// and unknown fields are ignored. A value of the wrong kind is INVALID_ARGUMENT, as the gateway
// answers a body it can't read.

import type { DescMessage, JsonObject, JsonValue, MessageShape } from '@bufbuild/protobuf';
import { base64Decode } from '@bufbuild/protobuf/wire';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { fromGatewayJson } from './protojson.ts';
import { messageOf } from './errors.ts';

/**
 * A service's gateway methods, `<pkg.Service>/<Method>` such as
 * `mq.object_store.SimpleObjectStore/GetObject`, each from a request body in the gateway's JSON
 * to its answer in the same JSON, as the router serves them. A failure rejects with an RpcError.
 */
export type GatewayMethods = Record<string, (body: JsonValue) => Promise<JsonValue>>;

export class JsonFields {
  private readonly json: JsonObject;
  private readonly what: string;

  private constructor(json: JsonObject, what: string) {
    this.json = json;
    this.what = what;
  }

  /** The fields of `json`, a message `what` names in errors. null and undefined have none. */
  static of(json: unknown, what: string): JsonFields {
    if (json === null || json === undefined) {
      return new JsonFields({}, what);
    }
    if (typeof json !== 'object' || Array.isArray(json)) {
      throw invalid(`${what} must be a JSON object`);
    }
    return new JsonFields(json as JsonObject, what);
  }

  /** The field's value, or undefined when it's absent or null. */
  value(name: string): JsonValue | undefined {
    const json = this.json[name] ?? this.json[jsonName(name)];
    return json === null ? undefined : json;
  }

  string(name: string): string {
    return this.typed(name, 'string', '');
  }

  bool(name: string): boolean {
    return this.typed(name, 'boolean', false);
  }

  /** A bytes field, written in standard or URL-safe base64. */
  bytes(name: string): Uint8Array {
    const base64 = this.string(name);
    if (!/^[A-Za-z0-9+/\-_]*={0,2}$/.test(base64)) {
      throw invalid(`${this.what}.${name} must be base64`);
    }
    return base64Decode(base64);
  }

  /** A message field, or undefined when it's unset. */
  message(name: string): JsonFields | undefined {
    const json = this.value(name);
    return json === undefined ? undefined : JsonFields.of(json, `${this.what}.${name}`);
  }

  private typed<T extends string | boolean>(name: string, kind: 'string' | 'boolean', zero: T): T {
    const json = this.value(name) ?? zero;
    if (typeof json !== kind) {
      throw invalid(`${this.what}.${name} must be a ${kind}`);
    }
    return json as T;
  }
}

/** A message with a generated type, read from the gateway's JSON. Throws INVALID_ARGUMENT when it can't be read. */
export function readMessage<Desc extends DescMessage>(schema: Desc, json: unknown): MessageShape<Desc> {
  try {
    return fromGatewayJson(schema, (json ?? {}) as JsonValue);
  } catch (err) {
    throw invalid(messageOf(err));
  }
}

// protojson's JSON name: the proto name in lowerCamelCase
const jsonName = (name: string): string => name.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

const invalid = (message: string) => new RpcError(Code.INVALID_ARGUMENT, message);

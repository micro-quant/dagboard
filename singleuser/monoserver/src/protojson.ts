// The API gateway's JSON: protojson with lowerCamelCase names, int64 values as
// strings, NaN as "NaN" and unpopulated fields emitted, as grpc-gateway's default marshaler
// writes it, and unknown fields ignored, as it reads it.

import { fromJson, toJson, type DescMessage, type JsonObject, type JsonValue, type Message, type MessageShape } from '@bufbuild/protobuf';
import { isObject } from './json.ts';

export function fromGatewayJson<Desc extends DescMessage>(schema: Desc, json: JsonValue): MessageShape<Desc> {
  return fromJson(schema, asSent(json), { ignoreUnknownFields: true });
}

// A body comes over postMessage, whose structured clone keeps a field set to undefined, such as
// the unset values of the specs in a DAG that ui-core rebuilds. Over HTTP, JSON.stringify
// drops it, and protobuf-es fails on it, so it's read as sent: such a field absent, and such an
// item of a list null.
function asSent(json: unknown): JsonValue {
  if (Array.isArray(json)) {
    return json.map((item) => (item === undefined ? null : asSent(item)));
  }
  if (json === null || typeof json !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(json))) {
    return json as JsonValue;
  }
  return Object.fromEntries(Object.entries(json).filter(([, value]) => value !== undefined).map(([key, value]) => [key, asSent(value)]));
}

export function toGatewayJson<Desc extends DescMessage>(schema: Desc, message: MessageShape<Desc>): JsonValue {
  const json = toJson(schema, message, { alwaysEmitImplicit: true });
  emitUnsetMessages(schema, message, json);
  return json;
}

// protobuf-es emits unpopulated scalars, lists and maps, but not unset message fields, which
// Go's protojson writes as null. Neither emits an unset oneof.
function emitUnsetMessages(schema: DescMessage, message: Message, json: JsonValue): void {
  // The well-known types have JSON of their own, such as a string for a Timestamp.
  if (schema.file.name.startsWith('google/protobuf/') || !isObject(json)) {
    return;
  }
  const fields = message as unknown as Record<string, unknown>;
  for (const field of schema.fields) {
    if (field.oneof !== undefined) {
      const oneof = fields[field.oneof.localName] as { case: string | undefined; value?: unknown };
      if (field.fieldKind === 'message' && oneof.case === field.localName) {
        emitUnsetMessages(field.message, oneof.value as Message, json[field.jsonName]);
      }
      continue;
    }
    const value = fields[field.localName];
    switch (field.fieldKind) {
      case 'message':
        if (value === undefined) {
          json[field.jsonName] = null;
        } else {
          emitUnsetMessages(field.message, value as Message, json[field.jsonName]);
        }
        break;
      case 'list':
        if (field.listKind === 'message') {
          const items = json[field.jsonName] as JsonValue[];
          (value as Message[]).forEach((item, i) => emitUnsetMessages(field.message, item, items[i]));
        }
        break;
      case 'map':
        if (field.mapKind === 'message') {
          const entries = json[field.jsonName] as JsonObject;
          for (const [key, item] of Object.entries(value as Record<string, Message>)) {
            emitUnsetMessages(field.message, item, entries[key]);
          }
        }
        break;
      case 'scalar':
      case 'enum':
        // protobuf-es already emits them, unset or not
        break;
    }
  }
}

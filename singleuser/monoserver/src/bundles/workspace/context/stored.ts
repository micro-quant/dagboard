// The workspace's objects as the store keeps them, each a google.protobuf.Any in the gateway's JSON,
// and as their messages.

import { create, type DescMessage, type JsonObject, type MessageShape } from '@bufbuild/protobuf';
import { fromGatewayJson, toGatewayJson } from '../../../protojson.ts';
import type { ObjectKey } from '../../../store/object-store.ts';

/** The commit of the workspace's last push to each repo, by `<host>/<path>`, which stays in the browser. */
export const PUSHES: ObjectKey = { type: 'google.protobuf.Struct', id: 'repo.pushes' };

/** A stored object as its message: undefined when it's another type, and empty when the save had none. */
export function stored<Desc extends DescMessage>(schema: Desc, type: string, object: JsonObject | null): MessageShape<Desc> | undefined {
  if (object === null) {
    return create(schema);
  }
  const { '@type': typeUrl, ...fields } = object;
  if (typeof typeUrl !== 'string' || typeUrl.slice(typeUrl.lastIndexOf('/') + 1) !== type) {
    return undefined;
  }
  return fromGatewayJson(schema, fields);
}

/** A message as the store saves it: packed in a google.protobuf.Any, in the gateway's JSON. */
export const packAny = <Desc extends DescMessage>(schema: Desc, type: string, message: MessageShape<Desc>): JsonObject =>
  ({ '@type': type, ...(toGatewayJson(schema, message) as JsonObject) });

/** @deprecated The earlier name of packAny, which read like TypeScript's `any`: use packAny. */
export const any = packAny;

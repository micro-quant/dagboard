// The routes of the gateway's methods: each reads its request from the gateway's JSON and
// writes its answer, or each message of its stream, back to it (protojson.ts).

import type { DescMessage, JsonValue, MessageShape } from '@bufbuild/protobuf';
import { Code, RpcError, type CallContext } from '@microquant/contracts/rpc';
import { fromGatewayJson, toGatewayJson } from '../protojson.ts';
import { messageOf } from '../errors.ts';

export type UnaryRoute = (body: JsonValue, context: CallContext) => Promise<JsonValue> | JsonValue;
export type StreamRoute = (body: JsonValue, context: CallContext) => AsyncIterable<JsonValue>;
export type SingleUserStream = (body: unknown, context: CallContext) => AsyncIterable<unknown>;

// The request as the gateway reads it: a body it can't read is INVALID_ARGUMENT.
export function request<Desc extends DescMessage>(schema: Desc, body: JsonValue): MessageShape<Desc> {
  try {
    return fromGatewayJson(schema, body);
  } catch (err) {
    throw new RpcError(Code.INVALID_ARGUMENT, messageOf(err));
  }
}

export function unary<Req extends DescMessage, Res extends DescMessage>(
  req: Req, res: Res, handle: (request: MessageShape<Req>, context: CallContext) => Promise<MessageShape<Res>> | MessageShape<Res>,
): UnaryRoute {
  return async (body, context) => toGatewayJson(res, await handle(request(req, body), context));
}

export function stream<Req extends DescMessage, Res extends DescMessage>(
  req: Req, res: Res, handle: (request: MessageShape<Req>, context: CallContext) => AsyncIterable<MessageShape<Res>>,
): StreamRoute {
  return async function* (body, context) {
    for await (const message of handle(request(req, body), context)) {
      yield toGatewayJson(res, message);
    }
  };
}

export const unimplemented = (method: string): RpcError =>
  new RpcError(Code.UNIMPLEMENTED, `The single-user monoserver doesn't serve ${method} yet`);

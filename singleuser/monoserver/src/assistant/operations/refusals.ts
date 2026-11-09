// The router's refusals of a dagboard ref whose bucket no source has, and what the model hears of them.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { SOURCES_ERROR_DOMAIN, UNKNOWN_SOURCE } from '@microquant/contracts/sources';

// The bucket a refusal says no source has, such as a removed source's or a mistyped one
export function unknownSource(err: unknown): string | undefined {
  if (!(err instanceof RpcError) || err.code !== Code.NOT_FOUND) {
    return undefined;
  }
  for (const detail of err.details) {
    if (isRecord(detail) && detail.domain === SOURCES_ERROR_DOMAIN && detail.reason === UNKNOWN_SOURCE && isRecord(detail.metadata)) {
      const { source } = detail.metadata;
      return typeof source === 'string' ? source : undefined;
    }
  }
  return undefined;
}

// What a tool says of a dagboard ref whose bucket no source has, so the model can fix the ref
export function noSourceText(err: unknown): string | undefined {
  const source = unknownSource(err);
  return source === undefined
    ? undefined
    : `no source is called ${source}, so no dagboard is there: list_dagboards names every dagboard there is`;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

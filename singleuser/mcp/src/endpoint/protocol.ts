// The JSON-RPC side of the endpoint: the MCP revisions it speaks, what it says it is, the
// messages, the error codes, and the errors a method throws.

/** The MCP revisions it speaks, the latest first, which it answers with when asked for another. */
export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const;

export const SERVER_INFO = { name: 'dagboard-ai', title: 'dagboard.ai', version: '0.1.0' };

// JSON-RPC's error codes, and MCP's for a resource it doesn't have
export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;
export const INTERNAL_ERROR = -32603;
export const RESOURCE_NOT_FOUND = -32002;

export interface JsonRpcMessage {
  jsonrpc: '2.0';
  id?: string | number | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

// A request the client cancelled, which gets no answer
export class Cancelled extends Error {}

export class RpcError extends Error {
  readonly code: number;
  readonly data: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

export const asObject = (params: unknown): Record<string, unknown> => {
  if (params === undefined || params === null) {
    return {};
  }
  if (typeof params !== 'object' || Array.isArray(params)) {
    throw new RpcError(INVALID_PARAMS, 'params must be an object');
  }
  return params as Record<string, unknown>;
};

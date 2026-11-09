// The extra checks test.sh makes when a fixture stores a dagboard (test.sh:188-233): the DAG
// must pass DagService/Validate, and each function node must list the inputs and outputs that
// FunctionService/GetFunction gives for its brick. Nodes whose brick the target doesn't have
// are skipped.

import type { Target, User } from './target.ts';

export const PUT_OBJECT = 'mq.object_store.SimpleObjectStore/PutObject';

const isObject = (x: unknown): x is Record<string, unknown> =>
  x !== null && typeof x === 'object' && !Array.isArray(x);

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

// jq's [.list[]?.name]: the names of a list's (or an object's) entries, null where one has none
const names = (list: unknown): unknown[] =>
  (Array.isArray(list) ? list : isObject(list) ? Object.values(list) : [])
    .map((entry) => (isObject(entry) ? entry.name ?? null : null));

// jq's index([$n]): membership with jq's equality
const has = (list: unknown[], name: unknown): boolean =>
  list.some((x) => JSON.stringify(x) === JSON.stringify(name));

interface FunctionNode {
  id: string;
  /** The brick's functionId, null if the node has none. */
  fid: unknown;
  inputs: unknown[];
  outputs: unknown[];
}

/** A DAG's function nodes, as test.sh lists them (test.sh:207-209). */
export function functionNodes(dag: unknown): FunctionNode[] {
  const nodes = isObject(dag) ? dag.nodes : undefined;
  const out: FunctionNode[] = [];
  for (const [id, node] of isObject(nodes) || Array.isArray(nodes) ? Object.entries(nodes) : []) {
    const fn = isObject(node) ? node.function : undefined;
    if (fn === undefined || fn === null || fn === false) {
      continue;
    }
    out.push({
      id,
      fid: isObject(fn) ? fn.functionId ?? null : null,
      inputs: names(isObject(fn) ? fn.inputs : undefined),
      outputs: names(isObject(fn) ? fn.outputs : undefined),
    });
  }
  return out;
}

/** How a node differs from its brick's metadata, as test.sh words it (test.sh:218-223). */
export function staleness(node: FunctionNode, metadata: unknown): string[] {
  const out: string[] = [];
  for (const d of ['inputs', 'outputs'] as const) {
    const brick = names(isObject(metadata) ? metadata[d] : undefined);
    const one = d.slice(0, -1);
    for (const name of brick.filter((n) => !has(node[d], n))) {
      out.push(`lacks ${one} "${name ?? ''}"`);
    }
    for (const name of node[d].filter((n) => !has(brick, n))) {
      out.push(`lists ${one} "${name ?? ''}", which the brick no longer has`);
    }
  }
  return out;
}

/**
 * Checks the dagboard a PutObject request stores, if it stores one. Resolves to why the check
 * failed, or undefined.
 */
export async function checkDagboard(target: Target, request: unknown, user: User,
  log: (line: string) => void): Promise<string | undefined> {
  const object = isObject(request) ? request.object : undefined;
  if (!isObject(object) || object['@type'] !== 'mq.dagboard.Dagboard') {
    return undefined;
  }
  const dag = object.dag ?? null;
  let invalid: string | undefined;
  try {
    const reply = await target.call('mq.dag.DagService/Validate', dag, user);
    // jq's `.items // {}` must print {}: no node errors
    const response = reply.ok ? reply.response : undefined;
    const items = response === null ? false : isObject(response) ? response.items ?? false : undefined;
    if (!reply.ok) {
      invalid = JSON.stringify(reply.error);
    } else if (!(items === false || (isObject(items) && Object.keys(items).length === 0))) {
      invalid = JSON.stringify(reply.response);
    }
  } catch (err) {
    invalid = message(err);
  }
  if (invalid !== undefined) {
    return `Invalid DAG\n\n${invalid}`;
  }
  log('Ok (valid DAG)');

  const stale: string[] = [];
  for (const node of functionNodes(dag)) {
    const label = `${node.id} (${node.fid ?? ''})`;
    let metadata: unknown;
    try {
      const reply = await target.call('mq.faasd.FunctionService/GetFunction', { functionId: node.fid }, user);
      if (!reply.ok) {
        log(`Skipped node ${label}: no such brick`);
        continue;
      }
      metadata = isObject(reply.response) ? reply.response.metadata : undefined;
    } catch {
      log(`Skipped node ${label}: no such brick`);
      continue;
    }
    const differences = staleness(node, metadata);
    if (differences.length > 0) {
      stale.push(`Stale node ${label}: ${differences.join('; ')}`);
    }
  }
  if (stale.length > 0) {
    return stale.join('\n');
  }
  log('Ok (function nodes match their bricks)');
  return undefined;
}

// Function ids and brick names: a function id's parts in faasd-central's grammar, the browser
// workspace's second name for its bricks, and the names a temporary brick may have.

import { bucketLabel } from '@microquant/contracts/names';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { BROWSER_NAMESPACE } from '@microquant/contracts/sources';
import { PRIVATE_BUCKET } from '../store/service.ts';

/** A function id's parts: a library brick's org, bucket, environment and path, or a temporary brick's bucket and name. */
export type BrickId =
  | { kind: 'temporary'; bucket: string; name: string }
  | { kind: 'library'; org: string; bucket: string; environment: string; path: string };

/**
 * A function id's parts, in faasd-central's grammar (utils/fn-id-utils.go):
 * `<org>.<bucket>/<environment>/<path>` for a function in a repository, which is a library brick
 * here, such as `_root.lib/examples/math.sqrt`, and `<org>.<bucket>/<path>` or `_private/<path>`
 * for a temporary one. Throws INVALID_ARGUMENT, as faasd-central does, for any other id.
 */
export function brickId(functionId: string): BrickId {
  const parts = functionId.split('/');
  if (parts.length === 3 && parts[0].includes('.')) {
    const dot = parts[0].indexOf('.');
    return { kind: 'library', org: parts[0].slice(0, dot), bucket: parts[0].slice(dot + 1), environment: parts[1], path: parts[2] };
  }
  if (parts.length === 2) {
    if (parts[0] !== PRIVATE_BUCKET && !parts[0].includes('.')) {
      throw new RpcError(Code.INVALID_ARGUMENT, "field 'FunctionId' is not in the correct format, expected '<org>.<bucket>/<fnPath>'");
    }
    return { kind: 'temporary', bucket: parts[0], name: parts[1] };
  }
  throw new RpcError(Code.INVALID_ARGUMENT, "field 'FunctionId' is not in the correct format");
}

// Python's keywords, which `keyword.kwlist` lists. Its soft keywords, such as `match` and `type`, are identifiers
const KEYWORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else',
  'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise',
  'return', 'try', 'while', 'with', 'yield',
]);

// A temporary brick's name, which saves and imports check: Python identifiers, in ASCII,
// joined by single dots, none of them a keyword, such as `math.square` or `_helper`. A dot stands
// for a folder, as in a module's path. The brick editor's save form in ui-core
// (SaveFunctionForm.tsx) takes the same names. Bricks already stored with another name still open
// and run.
export function checkBrickName(name: string): void {
  if (!name.split('.').every((part) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(part) && !KEYWORDS.has(part))) {
    throw new RpcError(Code.INVALID_ARGUMENT, `${JSON.stringify(name)} isn't a brick name: names are Python identifiers of letters, digits `
      + 'and underscores joined by single dots, such as math.square or _helper, and none of them a keyword such as class');
  }
}

// The browser workspace's bricks are `_private/<name>`, which `workspace/<name>` names too
export const browserId = (functionId: string): string =>
  (functionId.startsWith(`${BROWSER_NAMESPACE}/`) ? `${PRIVATE_BUCKET}/${functionId.slice(BROWSER_NAMESPACE.length + 1)}` : functionId);

// The edition's one bucket is _private: another bucket's temporary bricks don't exist here. Such
// an id is most often a library brick's name with its first part left out, as an AI model may
// write it, so the error says what the two kinds of names look like.
export function temporaryName(id: { bucket: string; name: string }): string {
  if (id.bucket !== PRIVATE_BUCKET) {
    throw new RpcError(
      Code.NOT_FOUND,
      `there's no ${bucketLabel(id.bucket)} bucket here: your own bricks have bare names, such as double, and a library's bricks start with `
        + 'its owner, such as microquant/brickutils/txt.uppercase',
    );
  }
  return id.name;
}

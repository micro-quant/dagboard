import { t } from '@microquant/model/core/i18n/locale';
import type { RuntimeEnvironmentId } from '@microquant/api-core';
import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import { displayText, parseRef, type Ref } from '@microquant/contracts/names';
import {
  isLocalName,
  libraryBrickForms,
  type LibraryBrickForms,
} from '@microquant/contracts/sources';
import type { FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import {
  DAGBOARD_FUNCTION_ICON,
  LINK_BRICK_ICON,
  NEW_PAGE_ID,
} from '@microquant/ui-kit/core/utils/constants.ts';

import type { Scope } from '../../core/tenant/scope.ts';
import { split } from '../../core/utils/string-utils.ts';

/**
 * A function's id as people read it, with no underscore names: `my.fn.name` for
 * `_private/my.fn.name`, `microquant/brickutils/txt.uppercase` for
 * `_root.lib/brickutils/txt.uppercase`, and `acme/shared/utils.math.square` for
 * `acme.shared/utils.math.square`. Any other text stays as it is.
 */
export function removeOrgPrefix(fnName: string): string {
  return displayText(fnName);
}

/**
 * Why a dagboard's node names a function that isn't there, in display names: a library's
 * brick, such as `microquant/examples/db.sqlite.query`, or `examples/db.sqlite.query` for a
 * library that `scope` names short, isn't in the library this app or org has, which can be older
 * than the dagboard; any other function was deleted.
 */
export function missingFunctionMessage(
  functionId: string,
  scope: Pick<Scope, 'shortLibraries'> = {}
): string {
  const name = removeOrgPrefix(functionId);
  const library =
    functionRefOf(functionId)?.environment !== undefined ||
    appBrickIds(scope).of(functionId) !== undefined;
  return library
    ? t("Logic Brick \"{name}\" isn't in its library here, which may be older than this dagboard", { name })
    : t('Logic Brick "{name}" no longer exists', { name });
}

/**
 * The two forms of the ids of the app's libraries' bricks, as `scope` names them: a brick of a
 * library it names short (Scope.shortLibraries) is `<library>/<module.path>` in the app, and
 * `_root.lib/<library>/<module.path>` where it's stored, such as in an id an earlier release
 * recorded. Any other id maps to itself.
 */
export const appBrickIds = (
  scope: Pick<Scope, 'shortLibraries'>
): LibraryBrickForms => libraryBrickForms(scope.shortLibraries ?? []);

/**
 * Whether `fnInfo` is a brick of one of the app's libraries, which every dagboard may use: a
 * library's, in its environment, or a source's whose namespace is a library that `scope` names
 * short, such as `brickutils/txt.uppercase`.
 */
export const isLibraryBrick = (
  fnInfo: FunctionInfo,
  scope: Pick<Scope, 'shortLibraries'>
): boolean =>
  fnInfo.type === 'permanent' ||
  (fnInfo.type === 'source' &&
    (scope.shortLibraries?.includes(fnInfo.bucket) ?? false));

/**
 * A brick's name and the module it's in, from its function id without its namespace, which the
 * brick's origin shows: `upper` in `examples` for `acme.shared/examples/upper`, and `uppercase` in
 * `brickutils/txt` for `_root.lib/brickutils/txt.uppercase`. A brick in no module has none.
 */
export function brickNameOf(functionId: string): {
  name: string;
  module: string;
} {
  const ref = functionRefOf(functionId);
  const path =
    ref === undefined
      ? functionId.replace(/^[^/]*[/]/, '')
      : [ref.environment, ref.name].filter(Boolean).join('/');
  const at = Math.max(path.lastIndexOf('.'), path.lastIndexOf('/'));
  return { name: path.slice(at + 1), module: at > 0 ? path.slice(0, at) : '' };
}

/**
 * A brick's kind, from its metadata's `kind`, which its module's `brick_kind` sets: a Link
 * Brick is a Logic Brick that is an API or data client, and runs as any brick does.
 */
export type BrickKind = 'logic' | 'link';

/** Each kind's names and icon, as the lists show them. */
export const BRICK_KINDS: Record<
  BrickKind,
  { name: string; plural: string; icon: string }
> = {
  logic: { name: 'Logic Brick', plural: 'Logic Bricks', icon: DAGBOARD_FUNCTION_ICON },
  link: { name: 'Link Brick', plural: 'Link Bricks', icon: LINK_BRICK_ICON },
};

/** The kind of the brick with `metadata`: a Logic Brick unless it's marked as a Link Brick. */
export function brickKindOf(
  metadata: Pick<FunctionMetadataJson, 'kind'> | undefined
): BrickKind {
  return metadata?.kind === 'link' ? 'link' : 'logic';
}

/**
 * Where a function is: the user's own, `private`; a user's in a bucket, `temporary`; a library's,
 * `permanent`, in its environment; or, in the single-user edition, a source's the user added
 * beside the workspace, `source`, whose bucket is the source's namespace, such as `rates`
 * or `github.com/acme/rates`, and whose id is `<namespace>/<module.path>`.
 */
type FunctionType = 'temporary' | 'private' | 'permanent' | 'source';

export type FunctionInfo =
  | {
      type: 'temporary' | 'private' | 'source';
      org: string;
      bucket: string;
      name: string;
    }
  | {
      type: 'permanent';
      org: string;
      bucket: string;
      name: string;
      environment: string;
    };

/** The page of a new, unsaved function, which is private. */
export function newFunctionPage(scope: Scope): FunctionInfo {
  return {
    type: 'private',
    org: scope.rootOrg,
    bucket: scope.privateBucket,
    name: NEW_PAGE_ID,
  };
}

/**
 * The parts of a function's id, in any form `parseRef` reads (@microquant/contracts/names):
 * - `<private bucket>/<name>` (private function)
 * - `<org>.<bucket>/<name>` (temporary function)
 * - `<org>.<bucket>/<environment>/<name>` (permanent function)
 *
 * and, in the single-user edition, `<namespace>/<module.path>`, which parseRef doesn't read, for a
 * source's brick: a local name has no `.`, and a published source's URI has a host's name
 * and two parts or more, so neither reads as an org's bucket.
 * @param scope - the scope the private bucket and the root org come from
 */
export function functionNameToInfo(fnName: string, scope: Scope): FunctionInfo {
  const info = functionInfoOf(fnName, scope);
  if (info === undefined) {
    console.error(
      `Expected function name format: <org>.<bucket>/<name> but got "${fnName}"`
    );
    throw new Error('Invalid Logic Brick name format.');
  }
  return info;
}

/**
 * The parts of a function's id, as functionNameToInfo reads them, or undefined for an id in none
 * of its forms, such as a stored node's id from an earlier naming scheme.
 */
export function functionInfoOf(
  fnName: string,
  scope: Scope
): FunctionInfo | undefined {
  // The scope's private bucket alone, as studio's and the app's ids name it
  const [first, name, ...rest] = fnName.split('/');
  if (first === scope.privateBucket && name && rest.length === 0) {
    return { type: 'private', org: scope.rootOrg, bucket: scope.privateBucket, name };
  }
  const ref = functionRefOf(fnName);
  const source = ref === undefined ? sourceBrickOf(fnName) : undefined;
  if (source !== undefined) {
    return { type: 'source', org: scope.rootOrg, ...source };
  }
  if (ref === undefined) {
    return undefined;
  }
  if (ref.org === scope.rootOrg && ref.bucket === scope.privateBucket) {
    return { type: 'private', org: ref.org, bucket: ref.bucket, name: ref.name };
  }
  return ref.environment === undefined
    ? { type: 'temporary', org: ref.org, bucket: ref.bucket, name: ref.name }
    : {
        type: 'permanent',
        org: ref.org,
        bucket: ref.bucket,
        environment: ref.environment,
        name: ref.name,
      };
}

// A source's brick's namespace and module path, from its id, `<namespace>/<module.path>`: the
// namespace is what comes before the last `/`, as @microquant/contracts/sources reads it, and is a
// local name, or a host's name and two parts or more
function sourceBrickOf(id: string): { bucket: string; name: string } | undefined {
  const slash = id.lastIndexOf('/');
  const bucket = id.slice(0, slash);
  const name = id.slice(slash + 1);
  const parts = bucket.split('/');
  const namespace =
    parts.length === 1
      ? isLocalName(bucket)
      : parts.length >= 3 && parts[0]!.includes('.') && parts.every((part) => part !== '');
  return slash > 0 && name !== '' && namespace ? { bucket, name } : undefined;
}

/**
 * The id of the function `fnInfo` names, the reverse of functionNameToInfo, without a permanent
 * function's environment: `<private bucket>/<name>`, a source's `<namespace>/<name>`, and
 * `<org>.<bucket>/<name>` for any other.
 */
export function functionIdOf(
  fnInfo: Pick<FunctionInfo, 'type' | 'org' | 'bucket' | 'name'>,
  scope: Scope
): string {
  if (fnInfo.type === 'source') return `${fnInfo.bucket}/${fnInfo.name}`;
  const orgAndBucket =
    fnInfo.org === scope.rootOrg && fnInfo.bucket === scope.privateBucket
      ? scope.privateBucket
      : `${fnInfo.org}.${fnInfo.bucket}`;
  return `${orgAndBucket}/${fnInfo.name}`;
}

// The parts of a function's id, or undefined for any other id
function functionRefOf(id: string): Ref | undefined {
  try {
    const ref = parseRef(id);
    return ref.kind === 'function' ? ref : undefined;
  } catch {
    return undefined;
  }
}

/** The ref of the function `fnInfo` names, as @microquant/contracts/names reads and shows it. */
export function functionRef(fnInfo: FunctionInfo): Ref {
  return {
    kind: 'function',
    org: fnInfo.org,
    bucket: fnInfo.bucket,
    ...(fnInfo.type === 'permanent' && { environment: fnInfo.environment }),
    name: fnInfo.name,
  };
}

export function isNodeFunctionOfType(
  node: NodeType,
  type: FunctionType,
  scope: Scope
) {
  // A node whose id reads as no function's is of no type, rather than failing the whole view
  return (
    node.type === 'function' &&
    functionInfoOf(node.functionId, scope)?.type === type
  );
}

/**
 * The id of a runtime written as `<org>.<bucket>/<name>`, as the bricks page writes a brick's runtime.
 */
export function runtimeEnvironmentId(runtime: string): RuntimeEnvironmentId {
  const [orgAndBucket, name] = runtime.split('/');
  const [org, bucket] = split(orgAndBucket!, '.', 2);
  return { org, bucket, name };
}

/**
 * A runtime's id written as `<org>.<bucket>/<name>`, as the bricks page writes it, or undefined when the id
 * lacks a part.
 */
export function runtimeName(
  id: RuntimeEnvironmentId | undefined
): string | undefined {
  return id?.org && id.bucket && id.name
    ? `${id.org}.${id.bucket}/${id.name}`
    : undefined;
}

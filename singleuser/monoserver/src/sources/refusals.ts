// The errors the sources refuse a request with. Those the app acts on carry a google.rpc.ErrorInfo
// of SOURCES_ERROR_DOMAIN, whose reason, such as READ_ONLY_SOURCE or UNTRUSTED_SOURCE, says which
// refusal it is, and whose metadata name the source.

import { Code, RpcError } from '@microquant/contracts/rpc';
import {
  BROWSER_NAMESPACE, BUILT_IN_SOURCE, CROSS_SOURCE, READ_ONLY_SOURCE, SOURCES_ERROR_DOMAIN, UNKNOWN_SOURCE, UNTRUSTED_SOURCE,
} from '@microquant/contracts/sources';
import { messageOf } from '../errors.ts';
import type { SourceRecord } from './driver.ts';

/** A google.rpc.ErrorInfo of the sources' refusals, in protojson, as a status's details hold it. */
const errorInfo = (reason: string, metadata: Record<string, string>) => ({
  '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, domain: SOURCES_ERROR_DOMAIN, metadata,
});

/** FAILED_PRECONDITION, with READ_ONLY_SOURCE: a write to a source the app may not write now. */
export const readOnly = (namespace: string, text: string): RpcError =>
  new RpcError(Code.FAILED_PRECONDITION, text, [errorInfo(READ_ONLY_SOURCE, { source: namespace })]);

/** FAILED_PRECONDITION: an update of a source whose kind has no versions. */
export const unversioned = (record: SourceRecord): RpcError =>
  new RpcError(Code.FAILED_PRECONDITION, `${record.title} has no versions to update to: the app reads it as it is`);

/** UNAVAILABLE: a source the app can't open now, with why. */
export const unreadable = (record: SourceRecord, err: unknown): RpcError =>
  new RpcError(Code.UNAVAILABLE, `The app can't read ${record.title} now: ${messageOf(err)}`);

/** UNAVAILABLE: a git library's request in an app without git sources. */
export const noGitSources = (): RpcError => new RpcError(Code.UNAVAILABLE, 'This app has no git sources');

/** NOT_FOUND, with UNKNOWN_SOURCE: a bucket that names no source. */
export const unknownSource = (bucket: string): RpcError =>
  new RpcError(Code.NOT_FOUND, `No source is called ${bucket}`, [errorInfo(UNKNOWN_SOURCE, { source: bucket })]);

/** FAILED_PRECONDITION, with BUILT_IN_SOURCE: a change or removal of a source by the name of one of the app's libraries that isn't a source of its own. */
export const builtIn = (namespace: string): RpcError => new RpcError(
  Code.FAILED_PRECONDITION, `${namespace} is one of the app's libraries, which its default sources hold: it can't be removed or changed on its own`,
  [errorInfo(BUILT_IN_SOURCE, { source: namespace })],
);

/** FAILED_PRECONDITION, with BUILT_IN_SOURCE: a change of the name, title or access of one of the app's default sources, called `title`. */
export const defaultSource = (namespace: string, title: string): RpcError => new RpcError(
  Code.FAILED_PRECONDITION, `${title} is one of the app's default sources, whose name, title and access stay as they are: remove it if you don't use it`,
  [errorInfo(BUILT_IN_SOURCE, { source: namespace })],
);

/** FAILED_PRECONDITION: a change or removal of the browser workspace. */
export const browserWorkspace = (): RpcError =>
  new RpcError(Code.FAILED_PRECONDITION, `The browser workspace is always there, as ${BROWSER_NAMESPACE}, and read-write`);

/** FAILED_PRECONDITION, with UNTRUSTED_SOURCE: a run of a git library's commit whose code the user hasn't trusted. */
export const untrustedCommit = (repo: string, commit: string): RpcError => new RpcError(
  Code.FAILED_PRECONDITION, `${repo} at ${commit} came from outside the app: review its code, and trust it, to run it`,
  [errorInfo(UNTRUSTED_SOURCE, { source: `${repo}@${commit}` })],
);

/** FAILED_PRECONDITION, with UNTRUSTED_SOURCE: a copy out of an untrusted source that the user hasn't trusted. */
export const untrustedCopy = (namespace: string, title: string): RpcError => new RpcError(
  Code.FAILED_PRECONDITION, `${title}'s code came from outside the app: see what the copy carries, and trust it, to copy it`,
  [errorInfo(UNTRUSTED_SOURCE, { source: namespace })],
);

/**
 * FAILED_PRECONDITION, with CROSS_SOURCE: a save of the dagboard titled `title` into the source
 * `namespace`, called `where`, that uses `bricks`, another plain-file source's.
 */
export function crossSource(title: string, namespace: string, where: string, bricks: string[]): RpcError {
  return new RpcError(
    Code.FAILED_PRECONDITION,
    `${JSON.stringify(title)} uses ${bricks.length === 1 ? 'a brick' : 'bricks'} from another source: ${bricks.join(', ')}. A dagboard in ${where} uses `
    + `its own bricks, the app's libraries' and git libraries', which it pins: open ${bricks.length === 1 ? 'the brick\'s' : 'a brick\'s'} code to copy it by hand, `
    + "or work in that source",
    [errorInfo(CROSS_SOURCE, { source: namespace, bricks: bricks.join(',') })],
  );
}

/** FAILED_PRECONDITION: a copy of the dagboard `id` out of the source called `title`, which uses `bricks`, that source's own. */
export function ownBricksStay(id: string, title: string, bricks: string[]): RpcError {
  return new RpcError(
    Code.FAILED_PRECONDITION,
    `${JSON.stringify(id)} uses ${title}'s own ${bricks.length === 1 ? 'brick' : 'bricks'}, ${bricks.join(', ')}, so it stays there: `
    + "a copy of a brick can't carry what its code imports. Open a brick's code to copy it by hand",
  );
}

/** INVALID_ARGUMENT: an id that isn't a git library's brick pinned to a commit. */
export const notPinnedBrick = (brick: string): RpcError =>
  new RpcError(Code.INVALID_ARGUMENT, `${JSON.stringify(brick)} isn't a git library's brick pinned to a commit, <repo>@<commit>/<module.path>`);

// Where a git source on GitHub or GitLab is, as its record keeps it, and the record that opens it at
// another commit. Its record's details are
//
//   {"repo": {"host", "path"}, "ref": "<the ref the user asked for, or the default branch's name>", "commit": "<the pinned commit's sha>", "private"?: true,
//    "base"?: "<the repo's commit the saves not pushed yet start on, those of rebase with it>", "rebase"?: "<the saves not pushed yet that an update left behind>"}
//
// `private` says the repo is private, so its reads send the user's token (git-tokens.ts). A source
// on a git server keeps where it is otherwise (git-server-sources.ts).

import type { JsonObject } from '@bufbuild/protobuf';
import { hostedRepo, type BundleOrigin, type HostedRepo, type SourceRead } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { isCommit } from '@microquant/contracts/sources';
import { isObject } from '../json.ts';
import type { SourceRecord } from './driver.ts';
import { detailsOf, type GitSourceAt } from './git-saves.ts';
import { serverDetails } from './git-server-sources.ts';

/**
 * Where a git source's record says it is, whether the repo is private, which `hidden` says, and the
 * saves not pushed yet. Throws for a record that doesn't say which repo on GitHub or GitLab and
 * which commit it is.
 */
export function hostedDetails(record: SourceRecord): GitSourceAt {
  const { repo, ref, commit, base, rebase } = record.details ?? {};
  const host = isObject(repo) ? repo.host : undefined;
  const path = isObject(repo) ? repo.path : undefined;
  const sha = (value: unknown) => value === undefined || (typeof value === 'string' && isCommit(value));
  if ((host !== 'github.com' && host !== 'gitlab.com') || typeof path !== 'string' || typeof ref !== 'string' || typeof commit !== 'string' || !isCommit(commit)
    || !sha(base) || !sha(rebase)) {
    throw new Error(`the app's record of ${record.title} doesn't say which repo and commit it is: remove it, and add it again`);
  }
  return {
    repo: { host, path }, ref, commit, ...(base !== undefined && { base: base as string }), ...(rebase !== undefined && { rebase: rebase as string }),
    hidden: record.details?.private === true,
  };
}

/** The details that open the source at another commit. INVALID_ARGUMENT for a version that isn't a commit's full sha. */
export function pinDetails(record: SourceRecord, version: string): JsonObject {
  if (!isCommit(version)) {
    throw new RpcError(Code.INVALID_ARGUMENT, `${JSON.stringify(version)} isn't a commit's full sha, which a review of ${record.title} answers`);
  }
  const server = serverDetails(record);
  if (server !== undefined) {
    return { server: { ...server.server }, ref: server.ref, commit: version };
  }
  const at = hostedDetails(record);
  // The saves not pushed yet go on top of the version, as the source opens at it
  const saves = at.base === undefined || at.rebase !== undefined ? at : { ...at, rebase: at.commit };
  return detailsOf({ ...saves, commit: version });
}

/** A repo on GitHub or GitLab, by its namespace. INVALID_ARGUMENT for one that isn't. */
export function repoOf(namespace: string): HostedRepo {
  const repo = hostedRepo(`https://${namespace}`);
  if (repo === undefined) {
    throw new RpcError(Code.INVALID_ARGUMENT, `${JSON.stringify(namespace)} isn't a repo on GitHub or GitLab, <host>/<owner>/<repo>`);
  }
  return repo;
}

/** Where a read of a git source says it is: its ref and commit. Throws for a read of another kind of source. */
export const gitOrigin = ({ origin }: SourceRead): Extract<BundleOrigin, { kind: 'git' }> => {
  if (origin.kind !== 'git') {
    throw new Error(`a git source was read as a ${origin.kind}`);
  }
  return origin;
};

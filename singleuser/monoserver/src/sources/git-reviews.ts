// What a newer commit of a git source or library changes, for the user to review before the app
// reads it: the files it changes, with those the user's saves not pushed yet change too marked as
// theirs, the bricks' metadata at both commits, as the repo keeps it, and the commit of the repo's
// that the user's own commits start on, which the host compares other commits with.

import type { SourceRead } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { FunctionMetadataSchema, type FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import type { GitBrickVersion, SourceFileChange } from '@microquant/contracts/sources';
import { unzip } from '../bundles/files.ts';
import { layoutOf, metadataPath, modulePath, readMetadataFile } from '../bundles/repo.ts';
import { toGatewayJson } from '../protojson.ts';
import { appLibraries, changes, outOfSync, type BundledSourceOptions } from './bundled.ts';
import type { SourceReview } from './driver.ts';
import type { GitObjects } from './git-objects.ts';
import { gitOrigin } from './git-records.ts';

/**
 * The review of `read`, the ref's newest commit, from what the app read at `from`, `bundle`: the
 * commits since `from` and the files they change, with the dagboards they'd put out of sync. Of
 * those, the files that the saves not pushed yet change too, `saved` being the files as they left
 * them, are the user's after the update, as its rebase writes them over: each says so, with its
 * diff from the user's version.
 */
export async function reviewOf(
  read: SourceRead, from: string, bundle: Uint8Array, bundled: BundledSourceOptions, saved?: Map<string, Uint8Array>,
): Promise<SourceReview> {
  const to = gitOrigin(read).commit;
  if (to === from) {
    return { from, to, commits: [], files: [], skipped: read.skipped };
  }
  const [before, after] = [unzip(bundle), unzip(read.bundle)];
  return {
    from, to, commits: read.commits ?? [], files: saved === undefined ? changes(before, after) : keptChanges(before, after, saved), skipped: read.skipped,
    outOfSync: await outOfSync(before, after, appLibraries(bundled)),
  };
}

/**
 * The files `after` changes from `before`, where those the user's saves, `saved`, change too from
 * `before` are marked kept, each with its change and diff from the user's version to `after`'s, or
 * left out where the user's is `after`'s already.
 */
export function keptChanges(before: Map<string, Uint8Array>, after: Map<string, Uint8Array>, saved: Map<string, Uint8Array>): SourceFileChange[] {
  const theirs = changes(before, after);
  const yours = new Set(changes(before, saved).map(({ path }) => path));
  const fromYours = new Map(changes(saved, after).map((file) => [file.path, file]));
  return theirs.flatMap((file) => {
    if (!yours.has(file.path)) {
      return [file];
    }
    const kept = fromYours.get(file.path);
    return kept === undefined ? [] : [{ ...kept, kept: true }];
  });
}

/** A brick at two commits, by its module path, with the metadata each keeps for its code there. */
export async function brickVersion(path: string, before: Map<string, Uint8Array>, after: Map<string, Uint8Array>): Promise<GitBrickVersion> {
  const [was, now] = await Promise.all([keptMetadata(path, before), keptMetadata(path, after)]);
  return { path, present: now.present, ...(was.metadata !== undefined && { before: was.metadata }), ...(now.metadata !== undefined && { after: now.metadata }) };
}

// The folder of a commit's library's package, in either format, or undefined for files with no library
function packageFolder(files: Map<string, Uint8Array>): string | undefined {
  try {
    return layoutOf(files).folder;
  } catch {
    return undefined;
  }
}

async function keptMetadata(path: string, files: Map<string, Uint8Array>): Promise<{ present: boolean; metadata?: FunctionMetadataJson }> {
  const folder = packageFolder(files);
  const code = folder === undefined ? undefined : files.get(`${folder}${modulePath(path)}.py`);
  if (code === undefined) {
    return { present: false };
  }
  const metadata = await readMetadataFile(files.get(metadataPath(path)), new TextDecoder().decode(code));
  return { present: true, ...(metadata !== undefined && { metadata: toGatewayJson(FunctionMetadataSchema, metadata) as FunctionMetadataJson }) };
}

/**
 * The repo's commit that the user's commit `commit` starts on, or undefined for one of the repo's
 * own, or one whose chain of the user's commits the workspace doesn't keep.
 */
export async function localBase(objects: GitObjects, commit: string): Promise<string | undefined> {
  if ((await objects.commit(commit))?.local === undefined) {
    return undefined;
  }
  try {
    return (await objects.localCommits(commit)).base;
  } catch (error) {
    if (error instanceof RpcError && error.code === Code.NOT_FOUND) {
      return undefined;
    }
    throw error;
  }
}

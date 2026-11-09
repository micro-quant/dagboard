// The Storage service's Share: where a dagboard lives, for its link.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { BROWSER_NAMESPACE } from '@microquant/contracts/sources';
import type { ShareCheck, ShareRequest } from '@microquant/contracts/storage';
import { dgbPath } from '../../bundles/repo.ts';
import { findFile } from '../folder/handles.ts';
import type { FolderDriver } from '../folder/index.ts';
import { checkShare } from '../folder/share.ts';
import type { ObjectStore } from '../object-store.ts';
import { RepoFolder } from '../repo/folder.ts';
import type { SourceFolders } from './source-folders.ts';

/**
 * Where the dagboard lives, for its link: in the browser alone, in a folder, in a folder
 * that's a git repo's working tree, or in a folder in a cloud drive, which syncs first,
 * so the check reads it as saved. A folder the app may not read is a folder whose access the
 * user can give again. A dagboard in a source the user added, by the request's bucket, lives
 * where the source is, as the source says.
 */
export async function shareCheck(
  store: ObjectStore, driver: FolderDriver | undefined, sources: SourceFolders | undefined, request: ShareRequest,
): Promise<ShareCheck> {
  const dagboard = request?.dagboard;
  if (typeof dagboard !== 'string' || dagboard === '') {
    throw new RpcError(Code.INVALID_ARGUMENT, "Share takes the dagboard's title");
  }
  const bucket = request.bucket;
  if (bucket !== undefined && (typeof bucket !== 'string' || bucket === '')) {
    throw new RpcError(Code.INVALID_ARGUMENT, "Share's bucket is the dagboard's bucket, or none for the workspace's");
  }
  // The workspace's own buckets start with `_`, as no source's namespace can
  if (bucket !== undefined && bucket !== BROWSER_NAMESPACE && !bucket.startsWith('_')) {
    if (sources?.share === undefined) {
      throw new RpcError(Code.NOT_FOUND, `No source is called ${bucket}`);
    }
    return sources.share(bucket, dagboard);
  }
  const status = await store.status();
  if (status.location !== 'folder' || driver === undefined) {
    return { where: 'browser' };
  }
  const repo = status.repo === undefined ? undefined : await driver.chosenRepo();
  if (repo !== undefined) {
    const read = status.access === 'granted'
      ? await driver.read(async (folder) => ({
        saved: (await findFile(folder, dgbPath(dagboard))) !== undefined, commit: folder instanceof RepoFolder ? folder.head : undefined,
      }))
      : undefined;
    const access = read === undefined && status.access === 'granted' ? 'prompt' : status.access;
    return { where: 'repo', repo, access, ...(read !== undefined && { saved: read.saved }), ...(read?.commit !== undefined && { commit: read.commit }) };
  }
  const drive = status.drive === undefined ? undefined : await driver.chosenDrive();
  if (drive !== undefined) {
    const saved = status.access === 'granted'
      ? await driver.read(async (folder) => (await findFile(folder, dgbPath(dagboard))) !== undefined)
      : undefined;
    const access = saved === undefined && status.access === 'granted' ? 'prompt' : status.access;
    return { where: 'drive', drive: drive.drive, id: drive.id, folder: status.folder, access, ...(saved !== undefined && { saved }) };
  }
  const checked = status.access === 'granted' ? await driver.read((folder) => checkShare(folder, dagboard)) : undefined;
  return checked ?? { where: 'folder', folder: status.folder, access: status.access };
}

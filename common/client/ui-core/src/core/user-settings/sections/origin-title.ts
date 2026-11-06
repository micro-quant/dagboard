import { originName, type BundleOrigin } from '@microquant/contracts/bundles';
import { t } from '@microquant/model/core/i18n/locale';

import { DRIVE_NAMES, shortCommit } from '../../bundles/sources/sources.ts';

/** Where a source came from, as its row names it: the repo at a ref and commit, a folder, or a .zip. */
export function originTitle(origin: BundleOrigin): string {
  switch (origin.kind) {
    case 'git':
      return t('The repo {name} at {ref}, commit {commit}', {
        name: originName(origin),
        ref: origin.ref,
        commit: shortCommit(origin.commit),
      });
    case 'folder':
      return t('The folder {name}', { name: origin.name });
    case 'drive':
      return t('The folder {name} in {drive}', {
        name: origin.name,
        drive: DRIVE_NAMES[origin.drive],
      });
    case 'file':
      return origin.name;
  }
}

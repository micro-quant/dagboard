// The libraries a sync names bricks by: as the device records a lock's, and by the library's old names.

import { libraryReference, type BrickIds } from '@microquant/contracts/dgb';
import type { PinnedCommit } from '@microquant/contracts/repo-layout';

// The libraries a lock gives commits, as the device records the folder's lock's
export const librariesText = (pins: readonly PinnedCommit[]): string =>
  pins.flatMap(({ repo, commit, library }) => (library === undefined ? [] : [`${library}=${repo}@${commit}`])).sort().join(' ');

// Brick ids that read the library's old names as its new one
export function alsoNaming(ids: BrickIds, libraries: string[]): BrickIds {
  return {
    reference: (id) => ids.reference(id),
    id: (reference) => {
      const named = libraryReference(reference);
      return named !== undefined && libraries.includes(named.library) ? `_private/${named.path}` : ids.id(reference);
    },
  };
}

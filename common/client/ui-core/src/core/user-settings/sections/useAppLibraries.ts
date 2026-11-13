// The app's libraries, whose names the workspace's library can't take.
import { useMemo } from 'react';
import { storedLibraryBrick } from '@microquant/contracts/sources';

import useAllFunctions from '../../../dashboards/hooks/useAllFunctions.ts';
import { useBackend } from '../../backend/BackendProvider.tsx';
import {
  appLibraries,
  useWorkspaceSources,
} from '../../sources/workspace-sources.ts';

/**
 * The app's libraries, by name: for a backend with sources, those that Sources lists, the
 * built-in ones and the default sources'; for any other, those whose bricks' stored ids, in the
 * catalogue's list, name them, `_root.lib/<library>/<module.path>`.
 */
export function useAppLibraries(): Set<string> {
  const { workspaceSources } = useBackend();
  const { data: listed } = useWorkspaceSources();
  const { data: functions } = useAllFunctions();
  return useMemo(
    () =>
      new Set(
        workspaceSources !== undefined
          ? listed === undefined
            ? []
            : appLibraries(listed)
          : Object.keys(functions?.items ?? {}).flatMap(
              (id) => storedLibraryBrick(id)?.library ?? []
            )
      ),
    [workspaceSources, listed, functions]
  );
}

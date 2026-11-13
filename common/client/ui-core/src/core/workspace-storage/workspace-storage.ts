// The workspace's storage, for a backend with the storage port: its status, which the
// Settings drawer shows and the first save's warning reads, and the request that the browser keep
// it. A tab asks once, after its first dagboard save, brick save, or import of a conversion or a source,
// while the workspace isn't persisted: that's when the user has work to lose. Opening a sample,
// changing a setting and the export reminder's own saves don't ask, since Firefox asks the user,
// which a visitor who only opened a sample shouldn't see. Chromium decides alone, so a later tab
// asks again, and may be granted once the app is installed or bookmarked. Where the port can keep
// the workspace in a folder too, its actions on the folder answer the new status.
import { useCallback, useState } from 'react';
import type {
  WorkspaceStorage,
  WorkspaceStorageStatus,
} from '@microquant/api-core';
import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';

import { useBackend } from '../backend/BackendProvider.tsx';
import { rejectionMessage } from '../backend/errors.ts';

const STATUS_KEY = ['workspace-storage'];

/** The storage's status, read again as each component that shows it mounts. Off without the port. */
export function useStorageStatus() {
  const { storage } = useBackend();
  return useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => storage!.status(),
    enabled: storage !== undefined,
    staleTime: 0,
  });
}

/** Reads the storage's status again, as when a sync stopped for the user's word under the page. */
export function refreshStorageStatus(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: STATUS_KEY });
}

// The ports a tab has asked through: one per tab, as its backend has one
const asked = new WeakSet<WorkspaceStorage>();

/**
 * Asks the browser to keep the workspace, and reads the status again once it answers. Resolves
 * with its answer.
 */
export async function askToKeep(
  storage: WorkspaceStorage,
  queryClient: QueryClient
): Promise<boolean> {
  asked.add(storage);
  const persisted = await storage.persist();
  await queryClient.invalidateQueries({ queryKey: STATUS_KEY });
  return persisted;
}

/** Asks as askToKeep does, unless the tab has asked already, or the workspace is persisted. */
async function requestPersistence(
  storage: WorkspaceStorage,
  queryClient: QueryClient
): Promise<void> {
  if (asked.has(storage)) return;
  asked.add(storage);
  if ((await storage.status()).persisted) return;
  await askToKeep(storage, queryClient);
}

/**
 * The request, for a saver to make once its save succeeds. It does nothing without the port, and
 * a failure stops nothing.
 */
export function usePersistenceRequest(): () => void {
  const { storage } = useBackend();
  const queryClient = useQueryClient();
  return useCallback(() => {
    if (!storage) return;
    requestPersistence(storage, queryClient).catch((error) =>
      console.error('failed to ask the browser to keep the workspace', error)
    );
  }, [storage, queryClient]);
}

/** The folder's actions, as the drawer and the notice run them: the one under way, and the backend's message when the last failed. */
export interface FolderAction {
  /**
   * Runs `action`, a call of the port's that answers the new status, or undefined when it changed
   * nothing, and resolves with whether it succeeded. It calls `action` at once, so that a click's
   * permission prompt comes from the click.
   */
  run: (
    action: (
      storage: WorkspaceStorage
    ) => Promise<WorkspaceStorageStatus | undefined>
  ) => Promise<boolean>;
  working: boolean;
  failed?: string;
}

export function useFolderAction(): FolderAction {
  const { storage } = useBackend();
  const queryClient = useQueryClient();
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState<string>();
  const run = useCallback<FolderAction['run']>(
    async (action) => {
      if (!storage) return false;
      const answer = action(storage);
      setWorking(true);
      setFailed(undefined);
      try {
        const status = await answer;
        if (status) queryClient.setQueryData(STATUS_KEY, status);
        return true;
      } catch (error) {
        setFailed(await rejectionMessage(error));
        // A failed sync may have found the folder gone
        await queryClient.invalidateQueries({ queryKey: STATUS_KEY });
        return false;
      } finally {
        setWorking(false);
      }
    },
    [storage, queryClient]
  );
  return { run, working, failed };
}

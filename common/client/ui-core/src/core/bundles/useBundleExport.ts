import { useCallback } from 'react';
import { create } from 'zustand';

import { useBackend } from '../backend/BackendProvider.tsx';
import { useShellSlotsIfAny } from '../layouts/main-layout/ShellSlots.tsx';
import { rejectionMessage } from '../backend/errors.ts';
import { bundleFileName, downloadBundle } from './bundle-download.ts';
import { useExportReminderSaver } from './useExportReminderSaver.ts';

/** The workspace's export under way, or one that failed, which the bundles' overlays show. */
interface ExportStatus {
  /** The backend's message, once the export failed. */
  failed?: string;
}

/** The workspace's export under way or failed, which Settings and the bundles' overlays show. */
export const useBundleStore = create<{
  status: ExportStatus | null;
  setStatus: (status: ExportStatus | null) => void;
}>((set) => ({
  status: null,
  setStatus: (status) => set({ status }),
}));

/**
 * Exports the workspace, the user's own backup, and downloads it, for a backend with bundles. A
 * dagboard isn't exported alone: it's shared from a place with a URI. It resolves with
 * whether the download started. The bundles' overlays show the export while it runs, and the
 * backend's message if it fails. The export is recorded, for Data's last export, once its
 * download starts, at the time it was asked for, as the bundle holds the workspace as it was then.
 */
export function useBundleExport(): () => Promise<boolean> {
  const { bundles } = useBackend();
  const saveExportReminder = useExportReminderSaver();
  const { track } = useShellSlotsIfAny();
  return useCallback(async () => {
    if (!bundles) return false;
    const asked = new Date();
    const exporting: ExportStatus = {};
    useBundleStore.setState({ status: exporting });
    let bytes: Uint8Array;
    try {
      bytes = await bundles.export();
    } catch (error) {
      const failed = { failed: await rejectionMessage(error) };
      useBundleStore.setState((state) =>
        state.status === exporting ? { status: failed } : state
      );
      return false;
    }
    downloadBundle(bytes, bundleFileName('workspace', asked));
    track?.('Dagboard shared', { method: 'export' });
    // Unless another export has started since
    useBundleStore.setState((state) =>
      state.status === exporting ? { status: null } : state
    );
    await saveExportReminder({ lastExport: asked.toISOString() }).catch(
      (error) => console.error('failed to record the export', error)
    );
    return true;
  }, [bundles, saveExportReminder, track]);
}

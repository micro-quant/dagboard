import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';
import { useEffect, useState } from 'react';
import { useStore } from 'zustand';

import { useShellSlotsIfAny } from '../../../../core/layouts/main-layout/ShellSlots.tsx';
import { watchLive } from '../utils/live-watch.ts';
import type { DagboardStore } from './dagboard-store.ts';

/**
 * Watches the dagboard while it's live, for an edition with live dagboards (the shell's
 * `liveResults`): in view mode only, as automatic refreshes run, while the viewer hasn't paused
 * them, and never for a subdagboard, a locked dagboard or one not saved yet, which no server has.
 * This effect keeps the watch, outside React, in step with the dagboard, the mode and the pause,
 * and starts it again when the edition says the dagboard's live sources changed.
 */
export function useLiveResults(
  store: DagboardStore,
  dagboard: { org: string; bucket: string; id: string },
  version: string | undefined,
  isViewMode: boolean
) {
  const { liveResults } = useShellSlotsIfAny();
  const paused = useStore(store, (s) => s.autoRefreshPaused);
  const { org, bucket, id } = dagboard;
  // Counts the edition's word that the sources changed, each of which starts the watch again
  const [sourcesChanged, setSourcesChanged] = useState(0);
  useEffect(() => {
    if (!liveResults?.onSourcesChange || id === NEW_PAGE_ID) {
      return;
    }
    return liveResults.onSourcesChange({ org, bucket, id }, () =>
      setSourcesChanged((n) => n + 1)
    );
  }, [liveResults, org, bucket, id]);
  useEffect(() => {
    const { locked, isSubdagboard } = store.getState();
    if (
      !liveResults ||
      !isViewMode ||
      paused ||
      locked ||
      isSubdagboard ||
      id === NEW_PAGE_ID
    ) {
      return;
    }
    const controller = new AbortController();
    void watchLive(
      store,
      liveResults,
      { org, bucket, id },
      version,
      controller.signal
    );
    return () => {
      controller.abort();
      // A live dagboard the viewer paused stays marked, so that its pause button stays to resume it
      const { live, autoRefreshPaused } = store.getState();
      store
        .getState()
        .setLive(
          live !== null && autoRefreshPaused
            ? { state: 'paused', nodes: live.nodes }
            : null
        );
    };
  }, [
    store,
    liveResults,
    org,
    bucket,
    id,
    version,
    isViewMode,
    paused,
    sourcesChanged,
  ]);
}

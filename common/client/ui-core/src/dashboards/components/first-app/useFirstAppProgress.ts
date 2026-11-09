import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';
import { useEffect, useMemo } from 'react';

import useLayoutStore from '../../../core/hooks/useLayoutStore.ts';
import { useShellSlotsIfAny } from '../../../core/layouts/main-layout/ShellSlots.tsx';
import {
  FIRST_APP_STEPS,
  stepToShow,
  type FirstAppState,
} from '../../../core/tips/first-app.ts';
import type { EditionTips } from '../../../core/tips/tip-sets.ts';
import { useFirstAppStore } from '../../../core/tips/useFirstAppStore.ts';
import { useDagboardContext } from '../../providers/DagboardProvider/DagboardProvider.tsx';
import { tutorialAnchors, useTutorialPage } from './useTutorialPage.ts';

interface FirstAppProgress {
  status: ReturnType<typeof useFirstAppStore.getState>['status'];
  /** What the steps read of the dagboard, the page and the tutorial */
  state: FirstAppState;
  /** The step to show, by its index, or -1 once every step is done or skipped */
  index: number;
  step: (typeof FIRST_APP_STEPS)[number] | undefined;
  /**
   * The step that Next goes on to: the first left, after the step that Back went to, and else
   * `index`
   */
  next: number;
  /** The anchors on screen, but in a dialog only while one's open */
  shown: string[];
  /** Whether a dialog is open, while a step whose control is on the page waits */
  dialog: boolean;
  /** The edition's hints, which go before a step's own */
  editionHints: EditionTips['firstApp'];
}

/**
 * Where the running tutorial is: the step to show, from what the dagboard and the page say is done.
 * While it's mounted, the tutorial counts as showing, and it finishes once no step is left.
 */
export function useFirstAppProgress(): FirstAppProgress {
  // ** global state ** //
  const nodesById = useDagboardContext((s) => s.nodesById);
  const edges = useDagboardContext((s) => s.edges);
  const valuesByNodeId = useDagboardContext((s) => s.valuesByNodeId);
  const saved = useDagboardContext(
    (s) => s.dashboard.id !== NEW_PAGE_ID && s.changeCount === 0
  );
  const editMode = useLayoutStore(
    (state) => state.dashboardEditMode !== undefined
  );
  const { tips: editionTips } = useShellSlotsIfAny();
  const status = useFirstAppStore((s) => s.status);
  const skipped = useFirstAppStore((s) => s.skipped);
  const back = useFirstAppStore((s) => s.back);
  const tried = useFirstAppStore((s) => s.tried);
  const finish = useFirstAppStore((s) => s.finish);
  const setShows = useFirstAppStore((s) => s.setShows);
  const anchors = useMemo(() => tutorialAnchors(editionTips), [editionTips]);
  const page = useTutorialPage(anchors);

  // ** local vars ** //
  const state: FirstAppState = {
    nodesById,
    edges,
    valuesByNodeId,
    editing: page.editing,
    editMode,
    tried,
    saved,
  };
  const index = stepToShow(state, skipped, back);
  // Back went to a step before the first left, which Next leaves
  const next = back === undefined ? index : stepToShow(state, skipped);

  // ** effects ** //
  useEffect(() => {
    setShows(true);
    return () => setShows(false);
  }, [setShows]);

  useEffect(() => {
    if (status === 'running' && index === -1) finish();
  }, [status, index, finish]);

  return {
    status,
    state,
    index,
    step: FIRST_APP_STEPS[index],
    next,
    shown: page.shown,
    dialog: page.dialog,
    editionHints: editionTips?.firstApp,
  };
}

import { useCallback, useEffect } from 'react';

import { keepGraphMiddle } from '../../../edit-mode/placement.ts';
import { paneMiddle } from './editor-edits.ts';
import type { EditorModel } from './useEditorModel.ts';
import type { EditorSources } from './useEditorSources.ts';

/**
 * What the graph editor does while it shows: it reads every node, gives the page's + the middle of
 * the graph in view, and lets the run details of a wire delete it while it's unlocked
 */
export function useEditorEffects({
  readNodes,
  dashboardId,
  view,
  pane,
  setWiresEditable,
  locked,
}: Pick<EditorSources, 'readNodes' | 'dashboardId' | 'setWiresEditable'> &
  Pick<EditorModel, 'view' | 'pane' | 'locked'>) {
  // The graph shows every node, so it reads those the view's computes left out
  useEffect(() => {
    readNodes();
  }, [readNodes]);

  // The page's + adds a node in the middle of the graph in view, while the editor shows
  const middle = useCallback(() => {
    const rect = pane.current?.getBoundingClientRect();
    return view.current?.screenToFlow(paneMiddle(rect)) ?? { x: 0, y: 0 };
  }, []);
  useEffect(() => keepGraphMiddle(dashboardId, middle), [dashboardId, middle]);

  // The run details of a wire offer to delete it while the editor shows, unlocked, for a tap or a
  // click where there's no key to press
  useEffect(() => {
    setWiresEditable(!locked);
    return () => setWiresEditable(false);
  }, [setWiresEditable, locked]);
}

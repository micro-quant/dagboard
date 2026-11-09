import { t } from '@microquant/model/core/i18n/locale';

import useLayoutStore from '../../../core/hooks/useLayoutStore.ts';
import { switchSoon } from '../../toolbar/view-switch.ts';
import type { Snap } from './divider-moves.ts';

export const SNAP_HINTS: Record<Snap, () => string> = {
  close: () => t('Release to close the graph'),
  expand: () => t('Release to expand the graph'),
};

/**
 * Closes the graph, as the toolbar's Graph does, or expands it, as the graph's control does,
 * with the press painted first, and then runs `done`, which it also runs where a
 * press already waits
 */
export function snapGraph(snap: Snap, editing: boolean, done: () => void) {
  const taken = switchSoon(
    snap === 'close'
      ? { button: 'graph', editing, graphOn: false, view: 'dagboard' }
      : { button: 'expand', editing, graphOn: true, view: 'graph' },
    () => {
      const store = useLayoutStore.getState();
      if (snap === 'close') {
        // The viewer's choice, which each dagboard opens with
        store.keepDashboardGraphShown(false);
      }
      if (snap === 'expand') {
        store.setDashboardSplit(false);
      } else if (editing) {
        store.setDashboardEditMode('layout');
      } else {
        store.setDashboardGraphShown(false);
      }
      done();
    }
  );
  if (!taken) {
    done();
  }
}

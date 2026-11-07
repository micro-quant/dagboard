// The graph editor's own controls, in the zoom bar's ⋯ menu: Reset layout and the lock.
import { t } from '@microquant/model/core/i18n/locale';

import type { GraphControl } from '../view-types.ts';

/** Reset layout, which forgets where the user put the boxes, and the lock, which shows whether it's on */
export function editorControls({
  locked,
  setLocked,
  resetLayout,
}: {
  locked: boolean;
  setLocked: (locked: boolean) => void;
  resetLayout: () => void;
}): GraphControl[] {
  return [
    {
      label: t('Reset graph layout'),
      title: t('Reset layout'),
      icon: 'tabler:layout-distribute-horizontal',
      'data-tour': 'graph-view-reset-layout',
      onClick: resetLayout,
    },
    {
      label: t('Lock the graph'),
      title: locked ? t('Unlock the graph') : t('Lock the graph'),
      icon: locked ? 'tabler:lock' : 'tabler:lock-open',
      pressed: locked,
      'data-tour': 'graph-view-lock',
      onClick: () => setLocked(!locked),
    },
  ];
}

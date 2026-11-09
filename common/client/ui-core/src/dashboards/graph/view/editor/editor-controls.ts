// The graph editor's own controls, in the zoom bar's ⋯ menu: Reset layout and the lock.
import { t } from '@microquant/model/core/i18n/locale';
import { openConfirmModal } from '@microquant/ui-kit/core/common/modals/useConfirmModal.tsx';

import type { GraphControl } from '../view-types.ts';

const RESET_ICON = 'tabler:layout-distribute-horizontal';

/**
 * Reset layout, which forgets where the user put the boxes, and the lock, which shows whether it's
 * on. The layout isn't one of the dagboard's edits, so Discard can't bring it back: Reset layout
 * asks first where it would forget a place the user chose (`userPlaced`), and resets a layout the
 * app placed entirely at once.
 */
export function editorControls({
  locked,
  setLocked,
  resetLayout,
  userPlaced,
}: {
  locked: boolean;
  setLocked: (locked: boolean) => void;
  resetLayout: () => void;
  userPlaced: boolean;
}): GraphControl[] {
  return [
    {
      label: t('Reset graph layout'),
      title: t('Reset layout'),
      icon: RESET_ICON,
      'data-tour': 'graph-view-reset-layout',
      onClick: () =>
        userPlaced
          ? openConfirmModal({
              title: t('Reset graph layout'),
              onConfirm: resetLayout,
              alert: {
                text: t('Every box you moved goes back to where the app places it.'),
              },
              confirmBtn: { label: t('Reset'), icon: RESET_ICON },
            })
          : resetLayout(),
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

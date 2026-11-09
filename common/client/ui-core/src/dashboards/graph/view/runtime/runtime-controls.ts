// The read-only graph's own control in the zoom bar: the compact graph's box colors.
import { t } from '@microquant/model/core/i18n/locale';

import type { GraphControl } from '../view-types.ts';

/** The compact graph's Box colors, which hides or shows the boxes' colours again; none in the full view */
export function runtimeControls({
  compact,
  kindsShown,
  setKindsShown,
}: {
  compact: boolean;
  kindsShown: boolean;
  setKindsShown: (shown: boolean) => void;
}): GraphControl[] | undefined {
  return compact
    ? [
        {
          label: t('Box colors'),
          title: kindsShown
            ? t('Hide the box colors')
            : t('Show the box colors'),
          icon: 'tabler:palette',
          pressed: kindsShown,
          'data-tour': 'dagboard-graph-kinds-toggle',
          onClick: () => setKindsShown(!kindsShown),
        },
      ]
    : undefined;
}

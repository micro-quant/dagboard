// The read-only graph's own control in the zoom bar: the graph's box colors.
import { t } from '@microquant/model/core/i18n/locale';

import type { GraphControl } from '../view-types.ts';

/**
 * The read-only graph's Box colors, in both its views, which hides or shows the legend of the
 * boxes' colours again, over the graph editor's boxes too
 */
export function runtimeControls({
  kindsShown,
  setKindsShown,
}: {
  kindsShown: boolean;
  setKindsShown: (shown: boolean) => void;
}): GraphControl[] {
  return [
    {
      label: t('Box colors'),
      title: kindsShown ? t('Hide the box colors') : t('Show the box colors'),
      icon: 'tabler:palette',
      pressed: kindsShown,
      'data-tour': 'dagboard-graph-kinds-toggle',
      onClick: () => setKindsShown(!kindsShown),
    },
  ];
}

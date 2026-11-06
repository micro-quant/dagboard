import { t } from '@microquant/model/core/i18n/locale';

import {
  useWidgetsStatus,
  WidgetsSettings,
} from '../../../dashboards/widgets/installed/WidgetsSettings.tsx';
import type { SharedSection } from './shared-section.ts';

/**
 * The outside widget packages installed, for a backend that installs them, where the edition
 * shows it (ShellSlots' widgetsSettings).
 */
export const WIDGETS: SharedSection = {
  id: 'widgets',
  get label() {
    return t('Widgets');
  },
  icon: 'tabler:puzzle',
  useStatus: useWidgetsStatus,
  Component: WidgetsSettings,
};

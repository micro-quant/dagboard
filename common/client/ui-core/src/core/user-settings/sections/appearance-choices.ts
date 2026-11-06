import { t } from '@microquant/model/core/i18n/locale';

import type {
  ColorScheme,
  SpotlightResults,
} from '../../types/UserSettings.ts';

/** What the theme follows: a scheme the user picked, or the system's. */
export type Theme = ColorScheme | 'system';

export const THEMES: { value: Theme; readonly label: string; icon: string }[] = [
  {
    value: 'light',
    get label() {
      return t('Light');
    },
    icon: 'tabler:sun',
  },
  {
    value: 'dark',
    get label() {
      return t('Dark');
    },
    icon: 'tabler:moon',
  },
  {
    value: 'system',
    get label() {
      return t('System');
    },
    icon: 'tabler:device-desktop',
  },
];

// What the search's setting is called, where the edition's search words don't say, and its choices
// in plain words: the stored 'global' and 'contextual' were once Global and Contextual
export const spotlightResultsLabel = () => t('Spotlight Results');
export const spotlightResultLabel = (result: SpotlightResults) =>
  result === 'global' ? t('Everything') : t('What fits the page');

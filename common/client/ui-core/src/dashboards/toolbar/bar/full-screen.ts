import { t } from '@microquant/model/core/i18n/locale';

/** The toolbar's Full screen, as a button or an item of ⋯: its label and icon. */
export interface FullScreenButton {
  label: string;
  icon: string;
}

/** Full screen, which turns to Exit full screen, with minimize's icon, in the full view. */
export function fullScreenButton(fullView: boolean): FullScreenButton {
  return fullView
    ? { label: t('Exit full screen'), icon: 'tabler:minimize' }
    : { label: t('Full screen'), icon: 'tabler:maximize' };
}

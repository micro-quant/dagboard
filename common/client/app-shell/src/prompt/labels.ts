import { t } from '@microquant/model/core/i18n/locale';

export const question = () => t('What do you want to dagboard?');

/** What the assistant's panel says under the question while no AI is linked. */
export const waiting = () => t('Ready to build this. Link an AI first, and I’ll start.');

/** Link AI's labels when the prompt opens it. */
export const linkFirstLabels = () => ({ title: t('Set up AI to start building'), action: t('Start building'), dismiss: t('Explore samples first') });

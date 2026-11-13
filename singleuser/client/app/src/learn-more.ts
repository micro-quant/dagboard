// The app's part of the shared shell's Learn more: the paid side's pages, or Pro & Enterprise, its
// own page, with its Upcoming badge; Discord and GitHub once the config has their URLs;
// microQuant's legal documents for the single-user edition; and what About says of where it
// runs.
import { t } from '@microquant/model/core/i18n/locale';
import type { LearnMoreSlot } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { PAID } from '#paid';
import { APP_CONFIG, type AppConfig } from './config.ts';
import { LEGAL } from './legal.ts';
import { learnMorePage, type PaidUi } from './paid-slots.ts';

/** Pro & Enterprise, the app's own page, where `#paid` gives no screens of its own. */
const PRO_PAGE = {
  title: 'Pro & Enterprise',
  icon: 'tabler:briefcase',
  to: '/pro',
  get badge() {
    return t('Upcoming');
  },
};

/** Learn more's part for the config, with the paid side's pages, where `#paid` gives its screens. */
export function appLearnMore({ discordUrl, githubUrl }: AppConfig, ui: PaidUi | undefined = PAID.ui): LearnMoreSlot {
  return {
    pages: ui === undefined ? [PRO_PAGE] : ui.pages.map(learnMorePage),
    links: [
      ...(discordUrl === undefined ? [] : [{ title: 'Discord', icon: 'tabler:brand-discord', href: discordUrl }]),
      ...(githubUrl === undefined ? [] : [{ title: 'GitHub', icon: 'tabler:brand-github', href: githubUrl }]),
    ],
    legal: LEGAL,
    get about() {
      return t(
        'It runs in your browser, with nothing to install and no account to create: Python and R run in the page, and your work stays in this browser until you export it or share it.',
      );
    },
  };
}

export const APP_LEARN_MORE: LearnMoreSlot = appLearnMore(APP_CONFIG);

// The app's sections of ui-core's Settings dialog, before the shared ones: Home,
// with the start page and what the home shows; AI, with the AI that dagboard.ai
// uses and the AI apps that use dagboard.ai; Account, where the build offers subscribers' sign-in;
// Privacy, with what the app sends and the switch for error reports; and
// Language, with the app's language, formats and time zone.
// The list's labels and statuses are here, and Account's, Privacy's and Language's content loads
// when Settings first shows it, so the app's first load carries none of it. AI's loads with the
// app, since the dialog scrolls to the part it's opened at as it shows the section, and its parts
// load their own heavier content (ai-settings.tsx).
import { HOME_SETTINGS } from '@microquant/app-shell/home/HomeSettings.tsx';
import { languageName, t } from '@microquant/model/core/i18n/locale';
import { lazyPart } from '@microquant/ui-core/core/common/lazy-part.tsx';
import type { SettingsSection } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { useLocaleChoice } from '@microquant/ui-kit/core/i18n/useT.ts';
import { Suspense, useSyncExternalStore } from 'react';
import { ACCOUNT, onRememberedSignIn, rememberedSignIn } from './account/config.ts';
import { AI_SETTINGS } from './ai-settings.tsx';
import { useErrorReports } from './error-reports.ts';

type SectionContent = SettingsSection['Component'];

/** A section's content that `load` imports when the section first shows, with nothing in its place until then. */
function lazySection(load: () => Promise<{ default: SectionContent }>): SectionContent {
  const Content = lazyPart(load);
  return function LazySection(props: { part?: string }) {
    return (
      <Suspense fallback={null}>
        <Content {...props} />
      </Suspense>
    );
  };
}

/** Whether this browser has a session, as the list says it, with no request. */
function useAccountStatus(): string {
  return useSyncExternalStore(onRememberedSignIn, rememberedSignIn) ? t('Signed in') : t('Not signed in');
}

/** Account's id, which `openSettings()` takes, and Google's sign-in comes back to. */
export const ACCOUNT_SECTION = 'account';

/** The section, where the build offers sign-in. */
const ACCOUNT_SETTINGS: SettingsSection = {
  id: ACCOUNT_SECTION,
  get label() {
    return t('Account');
  },
  icon: 'tabler:user-circle',
  useStatus: useAccountStatus,
  Component: lazySection(async () => ({ default: (await import('./account/AccountSettings.tsx')).AccountSettingsForm })),
};

/** Whether error reports are on, as the list says it. */
function usePrivacyStatus(): string {
  return useErrorReports() ? t('Error reports on') : t('Error reports off');
}

const PRIVACY_SETTINGS: SettingsSection = {
  id: 'privacy',
  get label() {
    return t('Privacy');
  },
  icon: 'tabler:shield-lock',
  useStatus: usePrivacyStatus,
  Component: lazySection(async () => ({ default: (await import('./privacy-settings.tsx')).PrivacySettingsForm })),
};

/** The language, as the list says it. */
function useLanguageStatus(): string {
  return languageName(useLocaleChoice().language);
}

const LANGUAGE_SETTINGS: SettingsSection = {
  id: 'language',
  get label() {
    return t('Language');
  },
  icon: 'tabler:language',
  useStatus: useLanguageStatus,
  Component: lazySection(async () => ({ default: (await import('./language-settings.tsx')).LanguageSettingsForm })),
};

export const APP_SETTINGS_SECTIONS: SettingsSection[] = [
  HOME_SETTINGS,
  AI_SETTINGS,
  ...(ACCOUNT === null ? [] : [ACCOUNT_SETTINGS]),
  PRIVACY_SETTINGS,
  LANGUAGE_SETTINGS,
];

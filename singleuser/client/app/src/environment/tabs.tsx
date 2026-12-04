// Settings → Environments' Variables and Secrets tabs, whose content loads only when one opens: their
// table, forms and the secrets' vault stay out of the app's first load.
import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react';
import { t } from '@microquant/model/core/i18n/locale';
import type { EnvironmentTab } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';

// The tab's content once its module has loaded, and nothing before
const loaded = (Content: LazyExoticComponent<ComponentType>): ComponentType =>
  function LoadedTab() {
    return (
      <Suspense fallback={null}>
        <Content />
      </Suspense>
    );
  };

/** Settings → Environments' Variables tab. */
export const VARIABLES_TAB: EnvironmentTab = {
  id: 'variables',
  get label() {
    return t('Variables');
  },
  icon: 'tabler:variable',
  Component: loaded(lazy(async () => ({ default: (await import('./VariablesTab.tsx')).Variables }))),
};

/** Settings → Environments' Secrets tab. */
export const SECRETS_TAB: EnvironmentTab = {
  id: 'secrets',
  get label() {
    return t('Secrets');
  },
  icon: 'tabler:lock-square',
  Component: loaded(lazy(async () => ({ default: (await import('./SecretsTab.tsx')).Secrets }))),
};

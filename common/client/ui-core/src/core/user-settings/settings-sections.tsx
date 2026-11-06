// The Settings dialog's own sections, after the edition's: Storage, for a backend with
// storage or bundles, Sources, for one with sources side by side, Environments, for one that pins
// the workspace's environment, Appearance, and Widgets, for a backend that installs widget packages
// where the edition shows it. Each saves a change at once, and is drawn as its groups with a rule
// between them, each control with one line of text under it, and Storage with a one-line intro
// first. Each section is in sections/, beside it.
import { useMemo } from 'react';

import { useBackend } from '../backend/BackendProvider.tsx';
import {
  useShellSlots,
  type SettingsSection,
} from '../layouts/main-layout/ShellSlots.tsx';
import { useHasEnvironment } from '../sources/EnvironmentUpdate.tsx';
import { APPEARANCE } from './sections/AppearanceSection.tsx';
import { ENVIRONMENTS } from './sections/EnvironmentsSection.tsx';
import { SOURCES } from './sections/SourcesSection.tsx';
import { STORAGE } from './sections/StorageSection.tsx';
import { WIDGETS } from './sections/WidgetsSection.ts';

/** The shared sections that the backend has, in their order. */
export function useSharedSettingsSections(): SettingsSection[] {
  const { bundles, storage, widgets, workspaceSources } = useBackend();
  const environment = useHasEnvironment();
  const { widgetsSettings = true } = useShellSlots();
  return useMemo(
    () => [
      // Only for a backend with what it shows
      ...(storage || bundles ? [STORAGE] : []),
      ...(workspaceSources ? [SOURCES] : []),
      ...(environment ? [ENVIRONMENTS] : []),
      APPEARANCE,
      // And Widgets only where the edition shows it
      ...(widgets && widgetsSettings ? [WIDGETS] : []),
    ],
    [storage, bundles, widgets, workspaceSources, environment, widgetsSettings]
  );
}

// The user's settings as the workspace's bundles carry them: the styles that stay with the browser,
// and the workspace's library the settings name.

import { clone, create } from '@bufbuild/protobuf';
import { AppearanceSchema, UserSettingsSchema, type UserSettings } from '@microquant/contracts/shared/settings';
import { LIBRARY_STYLE, WORKSPACE_LIBRARY } from '../../repo.ts';

/** The id the user's settings and the appearance are kept under, as ui-core saves them through backend-worker. */
export const SETTINGS_ID = 'studio.settings';

// The user settings' styles that are about this browser's copies of the work rather than the
// user's choices: the export reminder's state. They stay with the browser, so export
// leaves them out, and import keeps the workspace's own.
const BROWSER_STYLES = ['exportReminder'];

export const settingKey = (type: string, id: string) => `${type}\0${id}`;

/** The user's settings with the browser's styles taken from `own`, the workspace's, or left out. */
export function withBrowserStyles(settings: UserSettings, own?: UserSettings): UserSettings {
  const result = clone(UserSettingsSchema, settings);
  const styles = { ...result.siteAppearance?.styles };
  const ownStyles = own?.siteAppearance?.styles ?? {};
  for (const name of BROWSER_STYLES) {
    delete styles[name];
    if (Object.hasOwn(ownStyles, name)) {
      styles[name] = ownStyles[name];
    }
  }
  if (result.siteAppearance?.styles !== undefined || Object.keys(styles).length > 0) {
    result.siteAppearance ??= create(AppearanceSchema);
    result.siteAppearance.styles = styles;
  }
  return result;
}

/** The workspace's library the user's settings name, when they name one. */
export const libraryStyle = (settings: UserSettings | undefined): string | undefined => {
  const name = settings?.siteAppearance?.styles?.[LIBRARY_STYLE];
  return typeof name === 'string' ? name : undefined;
};

/** The user's settings naming `library` as the workspace's, or none, the default, when it's that or undefined. */
export function withLibrary(settings: UserSettings, library: string | undefined): UserSettings {
  const result = clone(UserSettingsSchema, settings);
  const styles = { ...result.siteAppearance?.styles };
  delete styles[LIBRARY_STYLE];
  if (library !== undefined && library !== WORKSPACE_LIBRARY) {
    styles[LIBRARY_STYLE] = library;
  }
  if (result.siteAppearance?.styles !== undefined || Object.keys(styles).length > 0) {
    result.siteAppearance ??= create(AppearanceSchema);
    result.siteAppearance.styles = styles;
  }
  return result;
}

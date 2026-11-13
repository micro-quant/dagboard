// The user's settings as the workspace's bundles carry them: the workspace's part of them, with the
// device's kept by each browser, and the workspace's library the settings name.

import { clone, create } from '@bufbuild/protobuf';
import { AppearanceSchema, UserSettingsSchema, type UserSettings } from '@microquant/contracts/shared/settings';
import { LIBRARY_STYLE, SETTINGS_ID, sharedSettings, WORKSPACE_LIBRARY, withDeviceSettings } from '../../repo.ts';

/** The id the user's settings and the appearance are kept under, as ui-core saves them through backend-worker. */
export { SETTINGS_ID };

export const settingKey = (type: string, id: string) => `${type}\0${id}`;

/** The workspace's part of the user's settings, and the device's that a browser keeps (repo/settings.ts). */
export { sharedSettings, withDeviceSettings };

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

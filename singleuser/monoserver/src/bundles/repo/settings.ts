// The settings files, in `.dagboard/settings/` as format 1 has them, but with each favourite a
// dagboard's ref and without the workspace's library, which pyproject.toml names; and what else the
// user's settings say about the repo: the dagboards whose results are kept with them, and the repo
// the workspace is pushed to.
//
// The user's settings hold two kinds of setting. The workspace's are what every reader of it
// shares: its favourite dagboards, the dagboards whose results are kept with them, the repo it's
// pushed to and its library's name, which format 4's settings.json keeps as favourites,
// keepResults, remote and library. The rest are this device's, such as the theme, the language,
// the starred bricks and the tips: they stay in the browser's own copy of the settings, and the
// workspace's files don't hold them, so two devices that keep the same workspace don't overwrite
// each other's.

import { clone, create, fromJson, toJson, type JsonObject, type JsonValue } from '@bufbuild/protobuf';
import { hostedRepo, type HostedRepo } from '@microquant/contracts/bundles';
import { refOfText, refText } from '@microquant/contracts/names';
import { SETTINGS_FILE, type WorkspaceSettings } from '@microquant/contracts/repo-layout';
import { AppearanceSchema, UserSettingsSchema, type Appearance, type UserSettings } from '@microquant/contracts/shared/settings';
import { isObject } from '../../json.ts';
import { canonicalJson, parseJson } from '../files.ts';
import type { BundleSettings } from '../format.ts';
import { checkId, readMessage } from './encoding.ts';
import { LIBRARY_STYLE } from './library.ts';
import { REPO_APPEARANCE, REPO_USER_SETTINGS } from './paths.ts';

/**
 * A setting's file, as format 1 has it, in `.dagboard/settings/`. The user's settings keep only the
 * workspace's (sharedSettings), and leave out its library, which pyproject.toml names.
 */
export function settingFile(part: { kind: 'user'; id: string; userSettings: UserSettings } | { kind: 'appearance'; id: string; appearance: Appearance }): { path: string; bytes: Uint8Array } {
  checkId(part.id, 'the repo');
  return part.kind === 'user'
    ? { path: REPO_USER_SETTINGS, bytes: canonicalJson({ id: part.id, userSettings: toJson(UserSettingsSchema, withFavouriteRefs(sharedSettings(withoutLibrary(part.userSettings)))) }) }
    : { path: REPO_APPEARANCE, bytes: canonicalJson({ id: part.id, appearance: toJson(AppearanceSchema, part.appearance) }) };
}

/** The setting in one of `.dagboard/settings/`'s files. Throws INVALID_ARGUMENT for one that isn't. */
export function readSettingFile(path: string, bytes: Uint8Array): { kind: 'user'; id: string; userSettings: UserSettings } | { kind: 'appearance'; id: string; appearance: Appearance } {
  const json = parseJson(path, bytes);
  const id = isObject(json) && typeof json.id === 'string' ? json.id : '';
  checkId(id, path);
  if (path === REPO_USER_SETTINGS) {
    const userSettings = readMessage(UserSettingsSchema, (json as Record<string, JsonValue>).userSettings, `${path}: userSettings`);
    return { kind: 'user', id, userSettings: withoutLibrary(withFavouriteKeys(userSettings)) };
  }
  return { kind: 'appearance', id, appearance: readMessage(AppearanceSchema, (json as Record<string, JsonValue>).appearance, `${path}: appearance`) };
}

/** The id the user's settings and the appearance are kept under, as the app saves them, and as format 3's settings files name them. */
export const SETTINGS_ID = 'studio.settings';

/**
 * The settings a format-4 workspace's settings.json holds, as the app keeps them, as format 3's
 * settings files would hold them: its favourites, the dagboards whose results are kept with them
 * and the repo it's pushed to in the user's settings, and its appearance. Its name, description
 * and version are the repo's, not the app's settings. Throws INVALID_ARGUMENT for an appearance
 * that isn't one.
 */
export function settingsOfFormat4({ favourites, keepResults, remote, appearance }: WorkspaceSettings): BundleSettings {
  const styles: JsonObject = {
    ...(keepResults !== undefined && keepResults.length > 0 && { [COMMITTED_STYLE]: [...keepResults] }),
    ...(remote !== undefined && { [REMOTE_STYLE]: remote }),
  };
  const user = favourites === undefined && Object.keys(styles).length === 0 ? undefined : withFavouriteKeys(create(UserSettingsSchema, {
    favourites: [...(favourites ?? [])], ...(Object.keys(styles).length > 0 && { siteAppearance: create(AppearanceSchema, { styles }) }),
  }));
  return {
    ...(user !== undefined && { user: { id: SETTINGS_ID, userSettings: user } }),
    ...(appearance !== undefined && { appearance: { id: SETTINGS_ID, appearance: readMessage(AppearanceSchema, appearance as JsonObject, `${SETTINGS_FILE}: appearance`) } }),
  };
}

/** The settings' style that keeps the dagboards whose results are kept with them, by id. */
const COMMITTED_STYLE = 'committedResults';

/** The settings' style that keeps the URL of the repo the user pushes the workspace to. */
const REMOTE_STYLE = 'gitRemote';

// The styles that are the workspace's, which its files keep: the rest are the device's
const SHARED_STYLES: readonly string[] = [COMMITTED_STYLE, REMOTE_STYLE, LIBRARY_STYLE];

// The device's styles that are about this browser's copies of the work, the export reminder's
// dates, so no file's ever stands for them, even as a starting value
const BROWSER_ONLY_STYLES: readonly string[] = ['exportReminder'];

/**
 * The workspace's part of the user's settings, which its files keep and every reader of it shares:
 * the favourite dagboards, and the styles that keep the dagboards whose results are kept with
 * them, the repo it's pushed to and its library's name. The rest are the device's.
 */
export function sharedSettings(userSettings: UserSettings): UserSettings {
  const styles = userSettings.siteAppearance?.styles ?? {};
  const shared: JsonObject = Object.fromEntries(SHARED_STYLES.filter((name) => Object.hasOwn(styles, name)).map((name) => [name, styles[name]!]));
  return create(UserSettingsSchema, {
    favourites: [...userSettings.favourites],
    ...(Object.keys(shared).length > 0 && { siteAppearance: create(AppearanceSchema, { styles: shared }) }),
  });
}

/**
 * Whether the user's settings hold none of what a settings file keeps: no favourite, and none of
 * the workspace's styles but its library's name, which pyproject.toml keeps instead. Settings that
 * hold only the device's, such as the theme and the tips, are so.
 */
export function sharesNothing(userSettings: UserSettings): boolean {
  const shared = sharedSettings(withoutLibrary(userSettings));
  return shared.favourites.length === 0 && shared.siteAppearance === undefined;
}

/**
 * The user's settings that `settings`, from the workspace's files or a bundle, bring to a browser
 * whose own are `own`: the workspace's part from `settings`, and the device's from `own`. Where
 * `own` has none of one of the device's settings, as in a browser that hasn't kept the workspace
 * before, the one `settings` has is its starting value, as a file written before the device's
 * settings stayed out of it has them; the export reminder's state never comes from `settings`.
 */
export function withDeviceSettings(settings: UserSettings, own?: UserSettings): UserSettings {
  const { siteAppearance: theirLook = {}, ...theirs } = deviceJson(settings);
  const { siteAppearance: myLook = {}, ...mine } = own === undefined ? {} : deviceJson(own);
  const { styles: theirStyles = {}, ...theirAppearance } = theirLook as JsonObject;
  const { styles: myStyles = {}, ...myAppearance } = myLook as JsonObject;
  const starting = Object.fromEntries(Object.entries(theirStyles as JsonObject).filter(([name]) => !BROWSER_ONLY_STYLES.includes(name)));
  const styles: JsonObject = { ...starting, ...(myStyles as JsonObject), ...sharedSettings(settings).siteAppearance?.styles };
  const look: JsonObject = { ...theirAppearance, ...myAppearance, ...(Object.keys(styles).length > 0 && { styles }) };
  return fromJson(UserSettingsSchema, {
    ...theirs, ...mine, favourites: [...settings.favourites], ...(Object.keys(look).length > 0 && { siteAppearance: look }),
  });
}

// The device's part of the user's settings, in protobuf's JSON form, which leaves out what isn't
// set: all but the favourites and the workspace's styles
function deviceJson(userSettings: UserSettings): JsonObject {
  const json = toJson(UserSettingsSchema, userSettings) as JsonObject;
  delete json.favourites;
  const styles = (json.siteAppearance as JsonObject | undefined)?.styles as JsonObject | undefined;
  SHARED_STYLES.forEach((name) => styles !== undefined && delete styles[name]);
  return json;
}

/** The dagboards whose results the user's settings keep with them, by id. */
export function committedResults(userSettings: UserSettings | undefined): Set<string> {
  const ids = userSettings?.siteAppearance?.styles?.[COMMITTED_STYLE];
  return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []);
}

/** The repo on GitHub or GitLab that the user's settings name for the workspace, or undefined when they name none. */
export function remoteOf(userSettings: UserSettings | undefined): HostedRepo | undefined {
  const remote = userSettings?.siteAppearance?.styles?.[REMOTE_STYLE];
  return typeof remote === 'string' ? hostedRepo(remote) : undefined;
}

// The user's settings without the workspace's library
function withoutLibrary(userSettings: UserSettings): UserSettings {
  if (!Object.hasOwn(userSettings.siteAppearance?.styles ?? {}, LIBRARY_STYLE)) {
    return userSettings;
  }
  const result = clone(UserSettingsSchema, userSettings);
  delete result.siteAppearance!.styles![LIBRARY_STYLE];
  return result;
}

// The key ui-core keeps a favourite dagboard under, `dashboard:<org>.<bucket>.<id>`, and the one
// files name it by from format 3 on, `dagboard:<ref>`, with the ref people see
const FAVOURITE_KEY = /^dashboard:([^.]+)\.([^.]+)\.(.+)$/s;
const FAVOURITE_REF = 'dagboard:';

// The user's settings with each favourite as files name it: `dagboard:<title>` for one of the
// user's own, which ui-core keeps as `dashboard:_root._private.<title>`
function withFavouriteRefs(userSettings: UserSettings): UserSettings {
  return withFavourites(userSettings, (favourite) => {
    const [, org, bucket, name] = FAVOURITE_KEY.exec(favourite) ?? [];
    return org === undefined ? favourite : `${FAVOURITE_REF}${refText({ kind: 'dagboard', org, bucket: bucket!, name: name! })}`;
  });
}

// The user's settings with each favourite as ui-core keeps it, from either form
function withFavouriteKeys(userSettings: UserSettings): UserSettings {
  return withFavourites(userSettings, (favourite) => {
    if (!favourite.startsWith(FAVOURITE_REF)) {
      return favourite;
    }
    try {
      const { org, bucket, name } = refOfText(favourite.slice(FAVOURITE_REF.length), 'dagboard');
      return `dashboard:${org}.${bucket}.${name}`;
    } catch {
      return favourite;
    }
  });
}

// The user's settings with each favourite mapped, or the same settings when none changes
function withFavourites(userSettings: UserSettings, map: (favourite: string) => string): UserSettings {
  const favourites = userSettings.favourites.map(map);
  if (favourites.every((favourite, i) => favourite === userSettings.favourites[i])) {
    return userSettings;
  }
  const result = clone(UserSettingsSchema, userSettings);
  result.favourites = favourites;
  return result;
}

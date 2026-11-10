import type { SettingsRepository } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';
import { notifyError } from '@microquant/ui-kit/core/utils/notification-utils.tsx';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { appBrickIds } from '../../../functions/utils/fn-utils.ts';
import { useBackend } from '../../backend/BackendProvider.tsx';
import { rejectionMessage } from '../../backend/errors.ts';
import { useScope } from '../../tenant/TenantProvider.tsx';
import type {
  ColorScheme,
  SpotlightResults,
  UserSettings,
} from '../../types/UserSettings.ts';
import {
  fromUserSettings,
  toUserSettings,
} from './converters/user-settings-converter.ts';
import { useAppliedColorScheme } from './useAppliedColorScheme.ts';
import { DEFAULT_USER_SETTINGS } from './useUserSettings.ts';

/** A dagboard's key in the user settings' favorites. */
export const favoriteDashboardKey = (
  org: string,
  bucket: string,
  dashboardId: string
) => `dashboard:${org}.${bucket}.${dashboardId}`;

/** A change to the user settings: the ones it makes of those it's given, or none to save nothing. */
type UserSettingsChange = (
  userSettings: UserSettings
) => UserSettings | undefined;

// The saves to each repository, one at a time in the order they were asked for, so that each
// changes the settings that the one before it saved, rather than the ones a render had
const saving = new WeakMap<SettingsRepository, Promise<unknown>>();

/**
 * Saves a change to the user settings as they are stored when its turn comes, and caches what it
 * saved. It reads them first, so a change another tab saved since this one loaded them is kept;
 * where they can't be read, it changes the ones cached here. A read of them that was still
 * on its way then is dropped, since it may have left before the save and would put the old ones
 * back.
 */
export default function useUserSettingsSaver() {
  const { rootOrg, privateBucket } = useScope();
  const { settingsRepository } = useBackend();
  const queryClient = useQueryClient();
  return useMutation({
    // A finished save is dropped at once, rather than kept for minutes with its change, whose
    // closure can hold a whole list, such as the sidebar's check of the favorites, which runs each
    // time the lists are read: nothing reads past saves from the cache
    gcTime: 0,
    mutationFn: ({ change }: { change: UserSettingsChange }) => {
      const before = saving.get(settingsRepository) ?? Promise.resolve();
      const saved = before.then(async () => {
        // None until they have loaded, as when the page has just opened, and nothing to change
        const cached = queryClient.getQueryData<UserSettings>([
          'user-settings',
        ]);
        if (!cached) return undefined;
        const stored = await settingsRepository
          .getUserSettings(rootOrg, privateBucket)
          .then((json) => fromUserSettings(json ?? DEFAULT_USER_SETTINGS))
          .catch(() => cached);
        const changed = change(stored);
        if (!changed) return undefined;
        const settings = toUserSettings(changed);
        await settingsRepository.saveUserSettings(
          rootOrg,
          privateBucket,
          settings
        );
        await queryClient.cancelQueries({ queryKey: ['user-settings'] });
        queryClient.setQueriesData<UserSettings>(
          { queryKey: ['user-settings'] },
          (_prev) => fromUserSettings(settings)
        );
        return settings;
      });
      saving.set(
        settingsRepository,
        saved.catch(() => undefined)
      );
      return saved;
    },
  });
}

// Each changes the settings as they are when its save's turn comes, not as this render had them,
// which a save asked for before it may have changed
export const useUserSettingsMutations = () => {
  const colorScheme = useAppliedColorScheme();
  const brickIds = appBrickIds(useScope());
  const { mutateAsync } = useUserSettingsSaver();
  // Resolves once the save has ended, however it ends, so that no caller is left with a
  // rejection to handle. A change the user asked for says when it wasn't saved; a quiet one,
  // such as dropping a deleted dagboard's star, is made again the next time it's needed
  const saveUserSettings = (
    change: UserSettingsChange,
    quiet = false
  ): Promise<void> =>
    mutateAsync({ change }).then(
      () => undefined,
      async (error: unknown) => {
        if (quiet) return;
        notifyError(
          t("Couldn't save your settings"),
          await rejectionMessage(error)
        );
      }
    );
  return {
    toggleFavoriteDashboard: async (
      org: string,
      dashboardId: string,
      bucket: string
    ) => {
      const clickedFavorite = favoriteDashboardKey(org, bucket, dashboardId);
      return saveUserSettings((userSettings) => {
        const currClickedStatus =
          userSettings.favoriteDashboards.includes(clickedFavorite);

        const newFavourites = currClickedStatus
          ? userSettings.favoriteDashboards.filter(
              (fav) => fav !== clickedFavorite
            )
          : [...userSettings.favoriteDashboards, clickedFavorite];

        return {
          ...userSettings,
          favoriteDashboards: newFavourites,
        };
      });
    },
    // Drops the favorites that `kept` doesn't keep, such as a deleted dagboard's, and saves only
    // when there are some
    dropFavoriteDashboards: async (kept: (favorite: string) => boolean) => {
      return saveUserSettings((userSettings) => {
        const favoriteDashboards = userSettings.favoriteDashboards.filter(kept);
        if (
          favoriteDashboards.length === userSettings.favoriteDashboards.length
        )
          return undefined;
        return { ...userSettings, favoriteDashboards };
      }, true);
    },
    // Moves a dagboard's star to where it moved, in the same place in the favorites, and saves
    // nothing when it wasn't starred
    moveFavoriteDashboard: async (
      from: { org: string; bucket: string; id: string },
      to: { org: string; bucket: string; id: string }
    ) => {
      const was = favoriteDashboardKey(from.org, from.bucket, from.id);
      const is = favoriteDashboardKey(to.org, to.bucket, to.id);
      return saveUserSettings((userSettings) => {
        if (was === is || !userSettings.favoriteDashboards.includes(was)) {
          return undefined;
        }
        const favoriteDashboards = userSettings.favoriteDashboards
          .filter((favorite) => favorite !== is)
          .map((favorite) => (favorite === was ? is : favorite));
        return { ...userSettings, favoriteDashboards };
      });
    },
    // Stars the brick with this id, or unstars it, and saves none once there's none. A library's
    // brick is starred by its stored id, as the stores keep it, so a release that names it
    // otherwise, such as one without default sources, still finds it; either form of its id is
    // the same brick, whose star it is
    toggleFavoriteBrick: async (id: string) => {
      const brick = brickIds.short(id);
      const same = (favorite: string) => brickIds.short(favorite) === brick;
      return saveUserSettings(({ favoriteBricks = [], ...rest }) => {
        const ids = favoriteBricks.some(same)
          ? favoriteBricks.filter((favorite) => !same(favorite))
          : [...favoriteBricks, brickIds.stored(id)];
        return {
          ...rest,
          ...(ids.length > 0 && { favoriteBricks: ids }),
        };
      });
    },
    // As dropFavoriteDashboards does, for the starred bricks, such as a deleted brick's
    dropFavoriteBricks: async (kept: (id: string) => boolean) => {
      return saveUserSettings(({ favoriteBricks = [], ...rest }) => {
        const ids = favoriteBricks.filter(kept);
        if (ids.length === favoriteBricks.length) return undefined;
        return {
          ...rest,
          ...(ids.length > 0 && { favoriteBricks: ids }),
        };
      }, true);
    },
    // Picks the other scheme from the one shown, which may be the system's
    toggleColorScheme: async () => {
      return saveUserSettings((userSettings) => ({
        ...userSettings,
        colorScheme: colorScheme === 'light' ? 'dark' : 'light',
      }));
    },
    // A scheme, or none to follow the system's again
    setColorScheme: async (colorScheme: ColorScheme | undefined) => {
      return saveUserSettings(({ colorScheme: _picked, ...rest }) => ({
        ...rest,
        ...(colorScheme && { colorScheme }),
      }));
    },
    setSpotlightResults: async (spotlightResults: SpotlightResults) => {
      return saveUserSettings((userSettings) => ({
        ...userSettings,
        spotlightResults,
      }));
    },
    // A name for the workspace's library, or none for the default
    setWorkspaceLibrary: async (workspaceLibrary: string | undefined) => {
      return saveUserSettings(({ workspaceLibrary: _named, ...rest }) => ({
        ...rest,
        ...(workspaceLibrary && { workspaceLibrary }),
      }));
    },
    // The URL of the repo the workspace is pushed to, or none
    setGitRemote: async (gitRemote: string | undefined) => {
      return saveUserSettings(({ gitRemote: _given, ...rest }) => ({
        ...rest,
        ...(gitRemote && { gitRemote }),
      }));
    },
    // Keeps the dagboard's last results with it in the workspace's files, or stops, and saves
    // nothing when that's how it is already, as for a deleted dagboard whose results weren't kept
    setResultsCommitted: async (dagboardId: string, committed: boolean) => {
      return saveUserSettings(({ committedResults = [], ...rest }) => {
        if (committedResults.includes(dagboardId) === committed) {
          return undefined;
        }
        const ids = committed
          ? [...committedResults, dagboardId]
          : committedResults.filter((id) => id !== dagboardId);
        return {
          ...rest,
          ...(ids.length > 0 && { committedResults: ids }),
        };
      });
    },
  };
};

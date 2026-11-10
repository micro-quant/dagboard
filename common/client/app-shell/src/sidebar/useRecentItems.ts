// The dagboards and bricks of the record that still exist, as the sidebar lists them,
// and the starred ones, its favorites: the dagboards and the bricks. Each list
// drops from the record the ids it doesn't find, once it has loaded, and from the user settings'
// favorites those it doesn't find where it looks (listed-places.ts), once the sources are read too.
// One of a source the user added beside the workspace names that source. A library's brick that an
// earlier release recorded or starred by its stored id, `_root.lib/<library>/<module.path>`, is
// found by the id the app gives it now, where the scope names its library short.
import { useEffect, useMemo, useRef } from 'react';
import { PRIVATE_BUCKET } from '@microquant/contracts/names';
import { useBackend } from '@microquant/ui-core/core/backend/BackendProvider.tsx';
import { sourceOfBucket, useWorkspaceSources } from '@microquant/ui-core/core/sources/workspace-sources.ts';
import { listingOrg } from '@microquant/ui-core/core/tenant/scope.ts';
import { useScope } from '@microquant/ui-core/core/tenant/TenantProvider.tsx';
import { favoriteDashboardKey, useUserSettings, useUserSettingsMutations } from '@microquant/ui-core/core/user-settings/index.ts';
import useAllDashboardSearchMetadata from '@microquant/ui-core/dashboards/hooks/useAllDashboardSearchMetadata.ts';
import useAllFunctions from '@microquant/ui-core/dashboards/hooks/useAllFunctions.ts';
import { appBrickIds, brickKindOf, functionNameToInfo } from '@microquant/ui-core/functions/utils/fn-utils.ts';
import { listedPlaces, type ListedPlaces } from './listed-places.ts';
import { dagboardKey, dropMissing, useRecent, type RecentKind } from './recent.ts';

/** What a group lists: dagboards, Logic Bricks or Link Bricks. */
export type GroupKind = 'dagboards' | 'bricks' | 'links';

/** A dagboard or a brick that the sidebar lists. */
export interface RecentItem {
  /** Its id in the record. */
  id: string;
  label: string;
  /** Its page. */
  href: string;
  /** The group of its kind: a Link Brick has its own. */
  kind: GroupKind;
  /** Its key in the user settings' favorites: a dagboard's `dashboard:…`, and a brick's id. */
  favorite: string;
  /** Whether it's a favorite. */
  starred: boolean;
  /** A dagboard's place, which starring it names. */
  dagboard?: { org: string; bucket: string; dashboardId: string };
  /** The title of the source it's in, for one of a source the user added beside the workspace. */
  source?: string;
}

/**
 * The starred ones that the workspace still has, by title, and the ones opened last, starred or
 * not, newest first: each undefined while it loads.
 */
export interface Listed {
  favorites: RecentItem[] | undefined;
  recent: RecentItem[] | undefined;
}

type Found = Map<string, Omit<RecentItem, 'starred'>>;

const NO_FAVORITES: string[] = [];

/** An id as it is. */
const same = (id: string) => id;

/**
 * The ids of this kind that `found` has, as items, newest first, each once: undefined while it
 * loads. `found` has each by `idOf` of its id in the record. Once it has loaded, the record drops
 * the ids it doesn't have.
 */
function useRecentItems(
  kind: RecentKind,
  found: Found | undefined,
  starred: Set<string>,
  idOf: (id: string) => string = same,
): RecentItem[] | undefined {
  const ids = useRecent()[kind];
  const org = listingOrg(useScope());
  // Only when the list changes, which is when it's read again, so a stale list can't drop what another tab just opened
  useEffect(() => {
    if (found !== undefined) {
      dropMissing(org, kind, (id) => found.has(idOf(id)));
    }
  }, [org, kind, found, idOf]);
  return useMemo(
    () =>
      found &&
      [...new Set(ids.map(idOf))].flatMap((id) => found.get(id) ?? []).map((item) => ({ ...item, starred: starred.has(item.favorite) })),
    [found, ids, starred, idOf],
  );
}

/**
 * The favorites of `found` that `keys` names, by title, `starred` being `keys` as `found` has them,
 * by `idOf` of each. Once `found`, the settings and `listed` have loaded, `drop` drops from the
 * settings the favorites that `found` doesn't have where it looks, as `listed` says, such as a
 * deleted dagboard's or brick's.
 */
function useFavorites(
  found: Found | undefined,
  keys: string[] | undefined,
  starred: Set<string>,
  listed: ((favorite: string) => boolean) | undefined,
  drop: (kept: (favorite: string) => boolean) => Promise<void>,
  idOf: (favorite: string) => string = same,
): RecentItem[] | undefined {
  const favorites = useMemo(
    () =>
      found &&
      keys &&
      [...found.values()]
        .filter((item) => starred.has(item.favorite))
        .map((item) => ({ ...item, starred: true }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [found, keys, starred],
  );

  // As the record does: only when the list is read again or the settings first load, so a stale list
  // can't drop what was just starred. Through a ref, which has the latest settings to save
  const dropping = useRef(drop);
  dropping.current = drop;
  const looks = useRef(listed);
  looks.current = listed;
  const foundAs = useRef(idOf);
  foundAs.current = idOf;
  const loaded = keys !== undefined;
  const placed = listed !== undefined;
  useEffect(() => {
    const where = looks.current;
    if (found !== undefined && loaded && where !== undefined) {
      const kept = new Set([...found.values()].map((item) => item.favorite));
      void dropping.current((favorite) => kept.has(foundAs.current(favorite)) || !where(favorite));
    }
  }, [found, loaded, placed]);

  return favorites;
}

/** The title of the source a bucket other than the workspace's is, or its name, which a sidebar row shows. */
function useSourceTitle(): (bucket: string) => string | undefined {
  const { data: listed } = useWorkspaceSources();
  return useMemo(() => {
    const sources = listed?.sources;
    return (bucket) => (bucket === PRIVATE_BUCKET ? undefined : (sourceOfBucket(bucket, sources)?.title ?? bucket));
  }, [listed]);
}

/**
 * Where the lists look, once the backend's sources, if it has any, are read: undefined while they
 * load, so that a source the app can't read now has its stars kept until its status says so.
 */
function useListedPlaces(): ListedPlaces | undefined {
  const scope = useScope();
  const { workspaceSources } = useBackend();
  const { data: listed, isFetching } = useWorkspaceSources();
  const reading = workspaceSources !== undefined && (listed === undefined || isFetching);
  const sources = listed?.sources;
  return useMemo(() => (reading ? undefined : listedPlaces(scope, sources)), [reading, scope, sources]);
}

/** The workspace's dagboards and its sources', by their id in the record: undefined while they load. */
function useFoundDagboards(): Found | undefined {
  const scope = useScope();
  const { data } = useAllDashboardSearchMetadata(listingOrg(scope));
  const sourceTitle = useSourceTitle();
  return useMemo(
    () =>
      data &&
      new Map(
        data.map(({ org, bucket, dashboardId }) => {
          const source = sourceTitle(bucket);
          return [
            dagboardKey(bucket, dashboardId),
            {
              id: dagboardKey(bucket, dashboardId),
              label: dashboardId,
              href: scope.links.storedDashboard(org, bucket, dashboardId),
              kind: 'dagboards',
              favorite: favoriteDashboardKey(org, bucket, dashboardId),
              dagboard: { org, bucket, dashboardId },
              ...(source !== undefined && { source }),
            },
          ];
        }),
      ),
    [data, scope, sourceTitle],
  );
}

/** The bricks of the workspace, its sources and its libraries, by their id, which is their key in the favorites too. */
function useFoundBricks(): Found | undefined {
  const scope = useScope();
  const { data } = useAllFunctions();
  const sourceTitle = useSourceTitle();
  return useMemo(
    () =>
      data &&
      new Map(
        Object.entries(data.items ?? {}).map(([id, metadata]) => {
          const fnInfo = functionNameToInfo(id, scope);
          const source = fnInfo.type === 'source' ? sourceTitle(fnInfo.bucket) : undefined;
          return [
            id,
            {
              id,
              label: fnInfo.name,
              href: scope.links.function(fnInfo),
              kind: brickKindOf(metadata) === 'link' ? 'links' : 'bricks',
              favorite: id,
              ...(source !== undefined && { source }),
            },
          ];
        }),
      ),
    [data, scope, sourceTitle],
  );
}

/** The dagboards that the sidebar lists, and whether the workspace has any at all, false while it loads. */
export function useDagboards(): Listed & { none: boolean } {
  const found = useFoundDagboards();
  const { data: keys } = useUserSettings((s) => s.favoriteDashboards);
  const starred = useMemo(() => new Set(keys ?? NO_FAVORITES), [keys]);
  const { dropFavoriteDashboards } = useUserSettingsMutations();
  const favorites = useFavorites(found, keys, starred, useListedPlaces()?.dagboard, dropFavoriteDashboards);
  const recent = useRecentItems('dagboards', found, starred);
  return { favorites, recent, none: found?.size === 0 };
}

/**
 * The bricks, Logic and Link Bricks, that the sidebar lists. A library's brick recorded or starred
 * by its stored id is found by the id the app gives it, and its star is kept.
 */
export function useBricks(): Listed {
  const found = useFoundBricks();
  const shortLibraries = useScope().shortLibraries;
  const idOf = useMemo(() => {
    const ids = appBrickIds({ shortLibraries });
    return (id: string) => ids.short(id);
  }, [shortLibraries]);
  const { data: keys } = useUserSettings((s) => s.favoriteBricks ?? NO_FAVORITES);
  const starred = useMemo(() => new Set((keys ?? NO_FAVORITES).map(idOf)), [keys, idOf]);
  const { dropFavoriteBricks } = useUserSettingsMutations();
  const listed = useListedPlaces()?.brick;
  const favorites = useFavorites(found, keys, starred, listed && ((favorite) => listed(idOf(favorite))), dropFavoriteBricks, idOf);
  const recent = useRecentItems('bricks', found, starred, idOf);
  return { favorites, recent };
}

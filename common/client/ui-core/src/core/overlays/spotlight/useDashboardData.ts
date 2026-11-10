import type { DashboardSearchData } from '@microquant/model/dashboards/types/DashboardSearchData';
import type {
  QueryObserverResult,
  RefetchOptions,
} from '@tanstack/react-query';

import { filterDBMDByTags } from '../../../dashboards/dashboards-page/components/data-list-processing/utils/DBMD-list-processing-utils.ts';
import useAllDashboardSearchMetadata from '../../../dashboards/hooks/useAllDashboardSearchMetadata.ts';
import { favoriteDashboardKey } from '../../user-settings/index.ts';

/** An order of the dagboards. */
type DashboardOrder =
  | 'recentlyUsed'
  | 'alphabeticalAsc'
  | 'alphabeticalDesc'
  | 'favorite';

/** Which dagboards the list shows, and in what order. */
interface DashboardQuery {
  search: string;
  limit?: number;
  /** The orders, each breaking the ties of the ones before. */
  sortByAttribute?: DashboardOrder[];
  tags?: string[];
  org: string;
  favoriteDashboards?: string[];
}

/** The dagboards the list shows, and how many there are in all. */
interface DashboardData {
  results: DashboardSearchData[];

  refetch: (
    options?: RefetchOptions
  ) => Promise<QueryObserverResult<DashboardSearchData[], Error>>;

  total: number;

  isLoading: boolean;
  /** Whether their read failed, with none read before to show. */
  failed: boolean;
}

/**
 * The dagboards of `org` whose name or description has `search` in it, with any of `tags`, in the
 * orders of `sortByAttribute`, and at most `limit` of them.
 */
const useDashboardData = (params: DashboardQuery): DashboardData => {
  const { data, refetch, isLoading, isError } =
    useAllDashboardSearchMetadata(params.org);
  const dashboardData = data ?? [];
  let results = dashboardData;
  // The spaces around the search don't count, such as the one a phone's keyboard adds after a word
  const lowerSearch = params.search.trim().toLowerCase();

  if (lowerSearch) {
    results = results.filter(
      (d) =>
        d.dashboardId.toLowerCase().includes(lowerSearch) ||
        d.description.toLowerCase().includes(lowerSearch)
    );
  }
  if (params.tags && params.tags.length > 0) {
    // The dagboards with any tag picked, and the favorites only where they're picked
    results = filterDBMDByTags(
      results,
      params.tags,
      params.favoriteDashboards ?? [],
      'any'
    );
  }

  const orders = params.sortByAttribute;
  if (orders?.length) {
    const favorites = params.favoriteDashboards;
    results = [...results].sort((a, b) => {
      for (const order of orders) {
        const cmp = compareDashboards(order, a, b, favorites);
        if (cmp !== 0) return cmp;
      }
      return 0;
    });
  }

  if (params.limit) {
    results = results.slice(0, params.limit);
  }

  return {
    results,
    refetch,
    total: dashboardData.length,
    isLoading,
    failed: isError && data === undefined,
  };
};

export default useDashboardData;

/** How `a` and `b` compare in `order`: the favorites first, the latest first, or by name. */
function compareDashboards(
  order: DashboardOrder,
  a: DashboardSearchData,
  b: DashboardSearchData,
  favoriteDashboards: string[] | undefined
): number {
  switch (order) {
    case 'favorite': {
      const isFavorite = (d: DashboardSearchData) =>
        favoriteDashboards?.includes(
          favoriteDashboardKey(d.org, d.bucket, d.dashboardId)
        );
      return Number(isFavorite(b)) - Number(isFavorite(a));
    }
    case 'recentlyUsed':
      return (
        new Date(b.lastUpdated).getTime() - new Date(a.lastUpdated).getTime()
      );
    case 'alphabeticalAsc':
      return a.dashboardId.localeCompare(b.dashboardId);
    case 'alphabeticalDesc':
      return b.dashboardId.localeCompare(a.dashboardId);
  }
}

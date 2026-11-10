import type { DagboardRef } from '@microquant/api-core';
import { useMutation, type QueryClient } from '@tanstack/react-query';

import { useBackend } from '../../core/backend/BackendProvider.tsx';
import { useScope } from '../../core/tenant/TenantProvider.tsx';
import { useUserSettingsMutations } from '../../core/user-settings/hooks/useUserSettingsSaver.ts';
import { queryClient } from '../../core/utils/queryClient.tsx';
import { forgetLayout } from '../graph/layout-storage.ts';

export default function useDashboardDeleter() {
  const { dagboardRepository } = useBackend();
  const scope = useScope();
  const { setResultsCommitted } = useUserSettingsMutations();
  return useMutation({
    mutationFn: ({
      org,
      bucket,
      dashboardId,
    }: {
      org: string;
      bucket: string;
      dashboardId: string;
    }) => {
      return dagboardRepository.delete({ org, bucket, id: dashboardId });
    },
    onSuccess: (_data, { org, bucket, dashboardId }) => {
      const own = bucket === scope.privateBucket;
      forgetDagboard(queryClient, { org, bucket, id: dashboardId }, own);
      queryClient.removeQueries({ queryKey: ['dashboard-search-data'] });
      // Its graph layout goes with it, so a dagboard made again under its name starts afresh
      forgetLayout({ org, bucket, id: dashboardId }, own);
      // So does keeping its results, which names the workspace's dagboards by their names alone:
      // a dagboard saved later under its name keeps none until the user says so
      if (own) {
        void setResultsCommitted(dashboardId, false);
      }
    },
  });
}

/**
 * Drops what the page keeps of a dagboard that's no longer at `ref`, deleted or moved elsewhere:
 * the dagboard, its snapshot and picture, which the backend deleted with it, and what the backend
 * kept beside it, the library it was built with and the libraries it waits on, and, for one of the
 * workspace's own (`own`), where it came from, which is kept by its name alone. A page opened at
 * `ref` again then reads that it isn't there, rather than showing it, and a dagboard saved there
 * later under its name reads its own, rather than opening locked under the banners of the one gone.
 */
export function forgetDagboard(
  queryClient: QueryClient,
  { org, bucket, id }: DagboardRef,
  own: boolean
) {
  for (const kind of [
    'dashboard',
    'dashboard-snapshot',
    'dashboard-preview',
    'library-note',
    'needed-libraries',
  ]) {
    queryClient.removeQueries({ queryKey: [kind, org, bucket, id] });
  }
  if (own) {
    queryClient.removeQueries({ queryKey: ['dagboard-source', id] });
  }
}

import useAllDashboardSearchMetadata from '../../../dashboards/hooks/useAllDashboardSearchMetadata.ts';
import { listingOrg } from '../../tenant/scope.ts';
import { useScope } from '../../tenant/TenantProvider.tsx';

/** The dagboards' ids, each once, in order. */
export function dagboardIds(
  dagboards: readonly { dashboardId: string }[]
): string[] {
  return [...new Set(dagboards.map(({ dashboardId }) => dashboardId))].sort();
}

/** The workspace's dagboards, by id, in order. */
export function useDagboardIds(): string[] {
  const scope = useScope();
  const { data: dagboards = [] } = useAllDashboardSearchMetadata(
    listingOrg(scope)
  );
  return dagboardIds(dagboards);
}

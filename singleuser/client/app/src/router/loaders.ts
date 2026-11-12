// What the pages' loaders read: the dagboards' list, a dagboard and a brick.
import { t } from '@microquant/model/core/i18n/locale';
import { isOwn, type Ref } from '@microquant/contracts/names';
import { listingOrg } from '@microquant/ui-core/core/tenant/scope.ts';
import { PageError } from '@microquant/ui-core/core/types/PageError.ts';
import { ensureAll } from '@microquant/ui-core/core/utils/ensureAll.ts';
import { rpcCodeFromResponse } from '@microquant/ui-core/core/utils/rpc-utils.ts';
import { allDashboardSearchMetadataQueryOptions } from '@microquant/ui-core/dashboards/hooks/useAllDashboardSearchMetadata.ts';
import { dashboardQueryOptions, retryDagboardRead } from '@microquant/ui-core/dashboards/hooks/useDashboard.ts';
import { functionInfoQueryOptions } from '@microquant/ui-core/functions/hooks/useFunctionInfo.ts';
import { runtimesQueryOptions } from '@microquant/ui-core/functions/hooks/useRuntimes.ts';
import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';
import { notFound } from '@tanstack/react-router';
import { APP_SCOPE, brickIdOfRef } from '../scope.ts';
import type { RouterContext } from './context.ts';

// The dagboards, which the list shows
export const prefetchDagboards = ({ context }: { context: RouterContext }) => {
  void context.queryClient.prefetchQuery(
    allDashboardSearchMetadataQueryOptions(context.backend.dagboardRepository, listingOrg(APP_SCOPE)),
  );
};

// The dagboard of a dagboard's page, which its route's loader finds. The app has the one org, so no
// org's dagboard has a page.
export async function loadDagboard(context: RouterContext, ref: Ref | undefined) {
  if (ref?.kind !== 'dagboard' || ref.org !== APP_SCOPE.org) {
    throw notFound();
  }
  // A dagboard the repository can't read has no page either. One that isn't there isn't read again,
  // as the page's own query doesn't, so the page says so at once rather than after the retries' 7 s.
  const dashboard = await context.queryClient
    .ensureQueryData({
      ...dashboardQueryOptions(context.backend.dagboardRepository, ref.org, ref.bucket, ref.name),
      retry: retryDagboardRead,
    })
    .catch(() => undefined);
  if (!dashboard) {
    throw notFound();
  }
  return { org: ref.org, bucket: ref.bucket, dashboardId: ref.name };
}

// The brick of a brick's page, which its route's loader finds, with the runtimes
export async function loadBrick(context: RouterContext, ref: Ref | undefined) {
  if (ref?.kind !== 'function') {
    throw notFound();
  }
  // A new brick has no id yet
  const functionId = isOwn(ref) && ref.name === NEW_PAGE_ID ? '' : brickIdOfRef(ref);
  try {
    const loaded = await ensureAll({
      functionInfo: () => context.queryClient.ensureQueryData(functionInfoQueryOptions(context.backend.functionCatalog, functionId)),
      runtimes: () => context.queryClient.ensureQueryData(runtimesQueryOptions(context.backend.runtimeCatalog, listingOrg(APP_SCOPE), '*', '*')),
    });
    if (loaded.runtimes.length === 0) {
      throw new PageError(t('There is no runtime to run Logic Bricks in.'), 500);
    }
    return { functionInfo: loaded.functionInfo, functionId };
  } catch (error) {
    const [code] = await rpcCodeFromResponse(error);
    if (code === 'NOT_FOUND' || code === 'INVALID_ARGUMENT') {
      throw notFound();
    }
    throw error;
  }
}

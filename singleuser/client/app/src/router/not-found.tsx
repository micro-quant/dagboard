// The pages a dagboard's or a published source's route shows when what its path names isn't there.
import { encodedPath, refOfRoute } from '@microquant/contracts/names';
import { t } from '@microquant/model/core/i18n/locale';
import { usePageTitle } from '@microquant/ui-core/core/overlays/DocumentTitleSyncronizer.tsx';
import NotFoundPage from '@microquant/ui-core/core/utility-pages/NotFoundPage.tsx';
import { NoDagboardFound, useDagboardName } from '@microquant/ui-core/dashboards/components/NoDagboardFound.tsx';
import { useParams } from '@tanstack/react-router';
import { pageRef, type PageParams } from './page-ref.ts';

export function DagboardNotFound() {
  const params = useParams({ strict: false }) as PageParams;
  const ref = pageRef('dagboards', params);
  useNotFoundTitle(ref?.bucket, ref?.name ?? params.dashboardId);
  return <NoDagboardFound bucket={ref?.bucket} dashboardId={ref?.name ?? params.dashboardId} containerHeight="100svh" withBackButton />;
}

// A published source's page that isn't there: its dagboard's, as a dagboard's page says it, or the
// not-found page for any other
export function PublishedNotFound({ host }: { host: string }) {
  const { _splat = '' } = useParams({ strict: false }) as PageParams;
  const ref = refOfRoute(`${host}/${encodedPath(_splat)}`);
  return ref?.kind === 'dagboard' ? <PublishedDagboardNotFound bucket={ref.bucket} name={ref.name} /> : <NotFoundPage />;
}

function PublishedDagboardNotFound({ bucket, name }: { bucket: string; name: string }) {
  useNotFoundTitle(bucket, name);
  return <NoDagboardFound bucket={bucket} dashboardId={name} containerHeight="100svh" withBackButton />;
}

// The tab says the page's heading, as every page's does. Only the route's page sets it: a
// dagboard's subdagboard that isn't there shows the same page inside it, under the dagboard's title.
function useNotFoundTitle(bucket: string | undefined, name: string | undefined) {
  usePageTitle(t('{name} not found', { name: useDagboardName(undefined, bucket, name) }));
}

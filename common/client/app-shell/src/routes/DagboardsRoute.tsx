// The dagboards' list at /dashboards, as studio's page shows it, with Convert a notebook or code
// above it; the workspace's backup and restore are in Settings' Your data. The home shows the
// app's own list. The tab says Dagboards.
import { ScrollArea } from '@mantine/core';
import { useRef } from 'react';
import { t } from '@microquant/model/core/i18n/locale';
import { useScrollKeptOnBack } from '@microquant/ui-core/core/hooks/useHistoryEntry.ts';
import { usePageTitle } from '@microquant/ui-core/core/overlays/DocumentTitleSyncronizer.tsx';
import { listingOrg } from '@microquant/ui-core/core/tenant/scope.ts';
import { useScope } from '@microquant/ui-core/core/tenant/TenantProvider.tsx';
import DashboardsPage from '@microquant/ui-core/dashboards/dashboards-page/DashboardsPage.tsx';
import useAllDashboardSearchMetadata from '@microquant/ui-core/dashboards/hooks/useAllDashboardSearchMetadata.ts';
import { useLocaleChoice } from '@microquant/ui-kit/core/i18n/useT.ts';

export default function DagboardsRoute() {
  // The tab says Dagboards, in the chosen language
  useLocaleChoice();
  usePageTitle(t('Dagboards'));
  // Back and Forward scroll the list back where it was, once it shows
  const viewport = useRef<HTMLDivElement>(null);
  const { status } = useAllDashboardSearchMetadata(listingOrg(useScope()));
  useScrollKeptOnBack(viewport, status !== 'pending');
  return (
    <ScrollArea
      viewportRef={viewport}
      h="100%"
      w="100%"
      pos="relative"
      scrollbars="y"
      // The scrollbar stays above the list's sticky controls
      styles={{ thumb: { zIndex: 3 } }}
    >
      <DashboardsPage />
    </ScrollArea>
  );
}

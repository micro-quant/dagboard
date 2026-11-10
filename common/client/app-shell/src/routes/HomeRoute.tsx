// The home page, in two states: the first visit's welcome while the
// workspace has no dagboard, or when the app opened here and Settings → Home's start page is
// Welcome; and once it has one, the prompt on one line, the samples' row when the
// edition has samples, and the dagboards, in a column of the home's width.
// The workspace decides, so no flag is lost with the site's data. The start page applies
// only where the app opened: Your dagboards, the logo, the sidebar's Home and Back show the home
// later. Once it shows what it loaded, it tells the edition (the home slot's `shown`), which
// may have shown a copy of the home until then. The home with the dagboards is titled Home,
// as the other pages are, and so is the tab while it shows; the welcome's headline is its own.
import { t } from '@microquant/model/core/i18n/locale';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Box, ScrollArea, Title } from '@mantine/core';
import { useScrollKeptOnBack } from '@microquant/ui-core/core/hooks/useHistoryEntry.ts';
import { useShellSlots } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { listingOrg } from '@microquant/ui-core/core/tenant/scope.ts';
import { useScope } from '@microquant/ui-core/core/tenant/TenantProvider.tsx';
import { useLocaleChoice } from '@microquant/ui-kit/core/i18n/useT.ts';
import { usePageTitle } from '@microquant/ui-core/core/overlays/DocumentTitleSyncronizer.tsx';
import useAllDashboardSearchMetadata from '@microquant/ui-core/dashboards/hooks/useAllDashboardSearchMetadata.ts';
import { useRouter } from '@tanstack/react-router';
import { Dagboards } from '../home/Dagboards.tsx';
import { SamplesRow } from '../home/SamplesRow.tsx';
import { useHomeSettings } from '../home/settings.ts';
import { Welcome } from '../home/Welcome.tsx';
import { Prompt } from '../Prompt.tsx';

/** What the home reads of the edition's router context: whether the app opened at the home. */
interface HomeRouterContext {
  opening: { home: boolean };
}

/** Whether this home is the page the app opened at, which the router says once: a later one isn't. */
function useOpenedHere(): boolean {
  const { opening } = useRouter().options.context as HomeRouterContext;
  const [opened] = useState(() => opening.home);
  useEffect(() => {
    opening.home = false;
  }, [opening]);
  return opened;
}

export default function HomeRoute() {
  const { home } = useShellSlots();
  const { startPage } = useHomeSettings();
  const openedHere = useOpenedHere();
  const { data, status } = useAllDashboardSearchMetadata(listingOrg(useScope()));
  const welcome = (startPage === 'welcome' && openedHere) || (status === 'success' && data.length === 0);
  const loaded = welcome || status !== 'pending';
  const shown = home?.shown;
  // Back and Forward scroll the dagboards back where they were, once they show
  const viewport = useRef<HTMLDivElement>(null);
  useScrollKeptOnBack(viewport, loaded && !welcome);
  // The tab says Home while the home shows its dagboards; the welcome's headline is its own
  useLocaleChoice();
  usePageTitle(welcome ? '' : t('Home'));
  // Before the browser paints it
  useLayoutEffect(() => {
    if (loaded) {
      shown?.(welcome);
    }
  }, [loaded, welcome, shown]);
  // While the list loads, the dagboards show their skeleton
  if (welcome) {
    return <Welcome />;
  }
  // As wide as the dagboards' grid, with the prompt across it
  return (
    <ScrollArea h="100%" w="100%" scrollbars="y" viewportRef={viewport}>
      <Box component="section" aria-labelledby="home-title" maw={1048} mx="auto" px={24} pt={{ base: 24, sm: 48 }} pb={40}>
        {/* As the other pages' titles are (AppPage) */}
        <Title order={1} id="home-title" fz={32} lh={1.15} lts="-0.02em" mb={24}>
          {t('Home')}
        </Title>
        <Prompt size="line" />
        {home?.samples && (
          <Box mt={14}>
            <SamplesRow samples={home.samples} />
          </Box>
        )}
        <Box mt={36}>
          <Dagboards />
        </Box>
      </Box>
    </ScrollArea>
  );
}

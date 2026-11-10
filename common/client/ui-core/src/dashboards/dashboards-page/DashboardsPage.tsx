import { t } from '@microquant/model/core/i18n/locale';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { Box, Grid, Group, Skeleton, Stack, VisuallyHidden } from '@mantine/core';

import { WorkspaceButtons } from '../../core/bundles/WorkspaceButtons.tsx';
import {
  historyEntryMemory,
  useHistoryEntryKey,
} from '../../core/hooks/useHistoryEntry.ts';
import {
  useInitializedLayoutStore,
  useListControlsInHeader,
} from '../../core/hooks/useLayoutStore.ts';
import { listingOrg } from '../../core/tenant/scope.ts';
import { useScope } from '../../core/tenant/TenantProvider.tsx';
import { useUserSettings } from '../../core/user-settings/index.ts';
import { refocusIfLost, useFocusChecks } from '../../core/utils/menu-focus.ts';
import useAllDashboardSearchMetadata from '../hooks/useAllDashboardSearchMetadata.ts';
import DataListProcessing from './components/data-list-processing/DataListProcessing.tsx';
import { useDagboardTagView } from './components/data-list-processing/hooks/useDagboardTagView.ts';
import { useDashboardsPageKeybindings } from './components/data-list-processing/hooks/useDashboardsPageKeybindings.ts';
import {
  useDBMDListProcessingStore,
  useSearchTermStore,
} from './components/data-list-processing/hooks/useDBMDListProcessingStore.ts';
import { useProcessedDBMDList } from './components/data-list-processing/hooks/useProcessedDBMDList.ts';
import {
  countDBMDTags,
  filterDBMDBySearchTerm,
  filterDBMDByTags,
  toggleTag,
} from './components/data-list-processing/utils/DBMD-list-processing-utils.ts';
import { DashboardsEmpty } from './components/DashboardsEmpty.tsx';
import { GroupedDBMDAccordionsWrapper } from './components/GroupedDBMDAccordions.tsx';
import { TagChipBar } from './components/TagChips.tsx';

/** The search the page had in each history entry it showed */
const searches = historyEntryMemory<string>();

/**
 * Keeps the page's search with its entry in the browser's history: Back or Forward to the page
 * brings back the search it had there, while a new visit, such as the sidebar's link, starts
 * without one, as the search goes with the page.
 */
function useSearchKeptOnBack() {
  const entry = useHistoryEntryKey();
  useEffect(() => {
    const search = useSearchTermStore.getState();
    const kept = searches.get(entry);
    if (kept !== undefined && kept !== search.searchTerm) {
      search.setSearchTerm(kept);
    }
    return () => {
      const { searchTerm, setSearchTerm } = useSearchTermStore.getState();
      searches.set(entry, searchTerm);
      setSearchTerm('');
    };
  }, [entry]);
}

export default function DashboardsPage() {
  // ** global state ** //
  const { data: DBMD = [], status } = useAllDashboardSearchMetadata(
    listingOrg(useScope())
  );
  const { data: favoriteDashboards = [] } = useUserSettings(
    (s) => s.favoriteDashboards
  );

  const [processingState, update] = useDBMDListProcessingStore();
  const [tagView] = useDagboardTagView();
  const controlsInHeader = useListControlsInHeader();
  const page = useRef<HTMLDivElement>(null);
  const keepFocus = useFocusChecks();

  // ** local state ** //
  const processed = useProcessedDBMDList(
    DBMD,
    processingState,
    favoriteDashboards,
    tagView
  );

  // **  local vars ** //
  const { searchTerm, selectedTags, tagMatch } = processingState;
  // The tags of the dagboards the search leaves, which the chip bar counts
  const tagCounts = useMemo(
    () =>
      tagView === 'chips'
        ? countDBMDTags(
            filterDBMDBySearchTerm(DBMD, searchTerm),
            favoriteDashboards,
            selectedTags
          )
        : [],
    [tagView, DBMD, searchTerm, favoriteDashboards, selectedTags]
  );
  // How many dagboards the search and the tags picked leave, which says whether the list is empty
  const matching = useMemo(
    () =>
      filterDBMDByTags(
        filterDBMDBySearchTerm(DBMD, searchTerm),
        selectedTags,
        favoriteDashboards,
        tagMatch
      ).length,
    [DBMD, searchTerm, selectedTags, favoriteDashboards, tagMatch]
  );

  // What the list's status region says for screen readers while a search or a tag is picked: how
  // many dagboards are left, or that none is, as the list changes under the search box silently.
  // With no dagboards at all, the page says that itself.
  const filtering = searchTerm !== '' || selectedTags.length > 0;
  const searchStatus =
    status !== 'success' || DBMD.length === 0 || !filtering
      ? ''
      : matching === 0
        ? t('No dagboard matches')
        : t('{count, plural, one {# dagboard matches} other {# dagboards match}}', {
            count: matching,
          });

  // ** handlers ** //
  // The wait before the list's first dagboard takes the focus from a search: one at a time, and
  // none left once the page has gone, which would move the focus on the page shown then
  const focusFirstCard = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(focusFirstCard.current), []);
  const handleSearchChange = useCallback(
    (value: string) => {
      update({ searchTerm: value });

      clearTimeout(focusFirstCard.current);
      if (value.length > 0) {
        focusFirstCard.current = setTimeout(() => {
          // focus first dashboard card
          const el = document.querySelector<HTMLElement>('.dashboard-card');
          if (el && el instanceof HTMLElement) {
            el.focus();
          }
        }, 10);
      }
    },
    [update]
  );

  // The empty list's Clear goes as the list comes back, so the focus it had goes to the list's
  // first dagboard rather than falling to the page
  const clearAll = () => {
    keepFocus(() =>
      refocusIfLost(() => [
        page.current?.querySelector<HTMLElement>('.dashboard-card'),
      ])
    );
    update({ searchTerm: '', selectedTags: [] });
  };

  // ** effects ** //
  useDashboardsPageKeybindings(processed, searchTerm, handleSearchChange);
  useSearchKeptOnBack();

  useInitializedLayoutStore(
    {
      dataListProcessingType: 'dashboards',
    },
    ['dataListProcessingType']
  );

  return (
    <Stack gap={5} ref={page}>
      <VisuallyHidden role="status" data-testid="dagboards-search-status">
        {searchStatus}
      </VisuallyHidden>
      {controlsInHeader ? (
        <WorkspaceButtons />
      ) : (
        // The list's controls, which a page's own header has, and which the page shows where the
        // header doesn't, such as on a phone
        <Group justify="space-between" align="flex-start" wrap="nowrap">
          <Box pl="sm" pt="sm">
            <DataListProcessing />
          </Box>
          <WorkspaceButtons />
        </Group>
      )}
      {status === 'pending' ? (
        <DashboardsSectionSkeleton />
      ) : (
        <>
          <TagChipBar
            counts={tagCounts}
            selectedTags={selectedTags}
            tagMatch={tagMatch}
            onToggle={(tag) =>
              update({ selectedTags: toggleTag(selectedTags, tag) })
            }
            onClear={() => update({ selectedTags: [] })}
            onMatch={(match) => update({ tagMatch: match })}
          />
          {status === 'success' && matching === 0 ? (
            <DashboardsEmpty
              dagboards={DBMD.length}
              onClear={clearAll}
            />
          ) : (
            <GroupedDBMDAccordionsWrapper
              data={processed}
              searchTerm={searchTerm}
            />
          )}
        </>
      )}
    </Stack>
  );
}

const DashboardsSectionSkeleton = () => {
  return (
    <Grid>
      {[...Array(6)].map((_, i) => (
        <Grid.Col key={i} span={{ base: 6, md: 3, xl: 2 }}>
          <Skeleton height={200} />
        </Grid.Col>
      ))}
    </Grid>
  );
};

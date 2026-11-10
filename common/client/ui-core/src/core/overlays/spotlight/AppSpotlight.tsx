import { t } from '@microquant/model/core/i18n/locale';
import { useState } from 'react';
import { Box, Divider, Modal, VisuallyHidden } from '@mantine/core';
import { Spotlight } from '@mantine/spotlight';
import { useLocation } from '@tanstack/react-router';

import useLayoutStore from '../../hooks/useLayoutStore.ts';
import { useShellSlotsIfAny } from '../../layouts/main-layout/ShellSlots.tsx';
import { useScope } from '../../tenant/TenantProvider.tsx';
import { useUserSettings } from '../../user-settings/index.ts';
import { useTagsFilter } from '../hooks/useTagsFilter.ts';
import { BrickTypeFilter } from './BrickTypeFilter.tsx';
import { CategoryHeader } from './CategoryHeader.tsx';
import { CategoryResults } from './CategoryResults.tsx';
import { EditionActions } from './EditionActions.tsx';
import { SearchBox } from './SearchBox.tsx';
import { groupWordsOf } from './spotlight-categories.ts';
import { SpotlightFilter } from './SpotlightFilter.tsx';
import { useSearchKey } from './useSearchKey.ts';
import { useSearchResults } from './useSearchResults.ts';

export type { CategoryWords } from './spotlight-categories.ts';

/**
 * The app's search: the edition's own actions that match it, then the dagboards and the bricks
 * that do, in a group for each category, or one category alone, with its filters.
 */
export const AppSpotlight = ({
  favoriteDashboards,
}: {
  favoriteDashboards: string[];
}) => {
  useSearchKey();
  // ** global state ** //
  const pathname = useLocation({
    select: (location) => location.pathname,
  });
  const scope = useScope();
  const [tagsFilter] = useTagsFilter();
  const { data: spotlightResults } = useUserSettings((s) => s.spotlightResults);
  // The edition's words, else studio's, and its own actions and results
  const {
    searchWords,
    spotlightActions = [],
    SpotlightResults: EditionResults,
  } = useShellSlotsIfAny();
  const wordsOf = groupWordsOf(searchWords);
  // An edition with actions of its own, such as the single-user app's Make…, creates with
  // them, so the categories have no New buttons
  const makes = spotlightActions.some(({ disabled }) => !disabled);

  const categoryToShow = useLayoutStore((state) => state.spotlightSearchType);
  const setActiveCategory = useLayoutStore(
    (state) => state.setSpotlightSearchType
  );

  // ** local state ** //
  const [query, setQuery] = useState('');
  // The types the bricks shown take and give, while one brick category is shown alone
  const [inputType, setInputType] = useState<string | null>(null);
  const [outputType, setOutputType] = useState<string | null>(null);

  // The edition's actions, such as Make…, while the search matches their title
  const editionActions = spotlightActions.filter(
    ({ title, disabled }) =>
      !disabled && title.toLowerCase().includes(query.trim().toLowerCase())
  );
  const {
    groups,
    totals,
    isLoading,
    failed,
    newActions,
    brickTypes,
    refetch,
  } =
    useSearchResults({
      pathname,
      scope,
      query,
      categoryToShow,
      spotlightResults,
      tagsFilter,
      inputType,
      outputType,
      makes,
      favoriteDashboards,
    });

  return (
    <Spotlight.Root
      query={query}
      onQueryChange={setQuery}
      onSpotlightOpen={refetch}
      // Its key is useSearchKey's
      shortcut={null}
      scrollable
      maxHeight="80vh"
      styles={{
        // these were defaulting to 9999, 201 is the default zIndex for modals
        overlay: {
          zIndex: 201,
        },
        inner: {
          zIndex: 201,
        },
      }}
    >
      {/* The dialog's name, which Mantine reads from its title */}
      <VisuallyHidden>
        <Modal.Title>{t('Search')}</Modal.Title>
      </VisuallyHidden>

      <SearchBox
        query={query}
        loading={Object.values(isLoading).some(Boolean)}
      />

      <Divider />

      <SpotlightFilter />

      {brickTypes !== undefined && (
        <BrickTypeFilter
          types={brickTypes}
          inputType={inputType}
          outputType={outputType}
          onInputType={setInputType}
          onOutputType={setOutputType}
        />
      )}

      <Spotlight.ActionsList
        sx={{
          '& > div': {
            width: '100%',
          },
        }}
      >
        {editionActions.length > 0 && (
          <EditionActions actions={editionActions} />
        )}
        {groups.map(({ category, actions }, i) => {
          const words = wordsOf(category);
          return (
            <Box
              key={category}
              w="100%"
              data-testid="spotlight-category"
              data-category={category}
            >
              {i > 0 && <Divider my="4px" />}
              <CategoryHeader
                category={category}
                name={words.name}
                titled={
                  spotlightResults === 'contextual' ||
                  (spotlightResults === 'global' && categoryToShow === category)
                }
                shown={actions.length}
                total={totals[category]}
                loading={isLoading[category]}
                onTryAgain={failed[category] ? refetch : undefined}
                onViewMore={() => setActiveCategory(category)}
                onBack={
                  categoryToShow === null || spotlightResults === 'contextual'
                    ? undefined
                    : () => setActiveCategory(null)
                }
                empty={query.trim() ? words.noMatch : words.empty}
                newLabel={words.newLabel}
                onNew={newActions[category]}
              />
              <CategoryResults
                actions={actions}
                loading={isLoading[category]}
              />
            </Box>
          );
        })}
        {EditionResults !== undefined && !categoryToShow && (
          <EditionResults query={query} />
        )}
      </Spotlight.ActionsList>
    </Spotlight.Root>
  );
};

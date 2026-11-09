// What each of the spotlight's categories is called, shows and lists.
import { t } from '@microquant/model/core/i18n/locale';

import { BRICK_KINDS } from '../../../functions/utils/fn-utils.ts';
import type { SearchWords } from '../../layouts/main-layout/ShellSlots.tsx';
import type { SpotlightSearchType } from './spotlight-context.ts';

/** A category's name, its New button's label, and what it says with nothing in it, if it says more than the rest. */
export interface CategoryWords {
  name: string;
  newLabel?: string;
  empty?: string;
}

/** A category's words as its group shows them, with what it says with nothing in it, or nothing that matches. */
interface GroupWords {
  name: string;
  newLabel?: string;
  empty: string;
  noMatch: string;
}

/**
 * Each category's name, its New button's label, where it has one, and what it says with nothing in
 * it, where it says more than the rest, as studio's spotlight shows them.
 */
const spotlightCategoryWords = (): Record<
  SpotlightSearchType,
  CategoryWords
> => ({
  dashboards: { name: t('Dashboards'), newLabel: t('New Dashboard') },
  functions: { name: BRICK_KINDS.logic.plural, newLabel: t('New Logic Brick') },
  links: { name: BRICK_KINDS.link.plural, empty: t('No Link Bricks yet') },
});

/** What studio's says for a category with nothing in it, or nothing that matches. */
const noResults = () => t('No results in this category...');

/** Each category's icon, beside its name. */
export const SPOTLIGHT_CATEGORY_ICONS: Record<SpotlightSearchType, string> = {
  dashboards: 'tabler:layout-dashboard',
  functions: BRICK_KINDS.logic.icon,
  links: BRICK_KINDS.link.icon,
};

/** The bricks each brick category lists. */
export const CATEGORY_KINDS = { functions: 'logic', links: 'link' } as const;

/** A category that lists bricks. */
type BrickCategory = keyof typeof CATEGORY_KINDS;

/** The brick category shown alone, if one is. */
export const brickCategoryOf = (
  category: SpotlightSearchType | null
): BrickCategory | undefined =>
  category === 'functions' || category === 'links' ? category : undefined;

/** Each category's words: the edition's, where it has its own, else studio's. */
export function groupWordsOf(
  searchWords: SearchWords | undefined
): (category: SpotlightSearchType) => GroupWords {
  const empty = searchWords?.empty ?? noResults();
  const noMatch = searchWords?.noMatch ?? empty;
  return (category) => {
    const words: CategoryWords = {
      ...spotlightCategoryWords()[category],
      ...searchWords?.categories?.[category],
    };
    return {
      name: words.name,
      newLabel: words.newLabel,
      empty: words.empty ?? empty,
      noMatch,
    };
  };
}

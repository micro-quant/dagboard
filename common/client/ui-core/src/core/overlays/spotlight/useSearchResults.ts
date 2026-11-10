import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';

import { newFunctionPage } from '../../../functions/utils/fn-utils.ts';
import { listingOrg, type Scope } from '../../tenant/scope.ts';
import type { SpotlightResults } from '../../types/UserSettings.ts';
import type { BrickTypes } from './BrickTypeFilter.tsx';
import { brickCategoryOf, CATEGORY_KINDS } from './spotlight-categories.ts';
import {
  getSpotlightContext,
  SPOTLIGHT_CATEGORIES,
  useLinkBrickPages,
  type SpotlightSearchType,
} from './spotlight-context.ts';
import {
  buildDashboardAction,
  buildFunctionAction,
  type SpotlightResult,
} from './result-actions.tsx';
import useDashboardData from './useDashboardData.ts';
import useFunctionData from './useFunctionData.ts';

/** What the spotlight searches, and where. */
interface SearchParams {
  /** The page's path, whose category comes first. */
  pathname: string;
  scope: Scope;
  /** The search's text. */
  query: string;
  /** The category shown alone, if one is. */
  categoryToShow: SpotlightSearchType | null;
  /** The user's Spotlight Results setting, once it's read. */
  spotlightResults: SpotlightResults | undefined;
  /** The tags Dagboards' filter has picked. */
  tagsFilter: string[];
  /** The types the bricks shown take and give, while one brick category is shown alone. */
  inputType: string | null;
  outputType: string | null;
  /** Whether the edition creates with actions of its own, so the categories have no New buttons. */
  makes: boolean;
  favoriteDashboards: string[];
}

/** A category's group of results. */
interface ResultGroup {
  category: SpotlightSearchType;
  actions: SpotlightResult[];
}

/** The spotlight's results, by category, and what its groups show about them. */
interface SearchResults {
  /** The groups shown, in order. */
  groups: ResultGroup[];
  /** How many there are in each category, whatever the search. */
  totals: Record<SpotlightSearchType, number>;
  isLoading: Record<SpotlightSearchType, boolean>;
  /** Whether each category's list failed to load, so that it says so rather than that nothing matches. */
  failed: Record<SpotlightSearchType, boolean>;
  /** Each category's New button's action, where it has one. */
  newActions: Partial<Record<SpotlightSearchType, () => void>>;
  /** The types the bricks of the brick category shown alone take and give, if one is. */
  brickTypes: BrickTypes | undefined;
  /** Reads the dagboards and the bricks again. */
  refetch: () => void;
}

/** How many results each group shows, when the categories are shown together. */
const BASE_LIMIT = 5;

/**
 * The results of the search, in groups: the category shown alone, or every category, the page's
 * own first, but one with nothing in it while there's no search text, unless it has its New
 * button or its list failed to load.
 */
export function useSearchResults({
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
}: SearchParams): SearchResults {
  const brickCategory = brickCategoryOf(categoryToShow);
  const linkPages = useLinkBrickPages();
  const pageCategory = getSpotlightContext(pathname, scope, linkPages);

  const dashboards = useDashboardData({
    search: query,
    limit: Infinity,
    sortByAttribute: ['favorite', 'alphabeticalAsc'],
    // The tags filter applies only where it shows, in Dagboards alone
    tags: categoryToShow === 'dashboards' ? tagsFilter : [],
    org: listingOrg(scope),
    favoriteDashboards,
  });
  const bricks = useFunctionData({
    search: query,
    limit: Infinity,
    scope,
    ...(brickCategory !== undefined && {
      inputType,
      outputType,
    }),
  });

  const results = {
    dashboards: dashboards.results,
    functions: bricks.results.filter(
      ({ kind }) => kind === CATEGORY_KINDS.functions
    ),
    links: bricks.results.filter(({ kind }) => kind === CATEGORY_KINDS.links),
  };
  const totals = {
    dashboards: dashboards.total,
    functions: bricks.totals[CATEGORY_KINDS.functions],
    links: bricks.totals[CATEGORY_KINDS.links],
  };
  const isLoading = {
    dashboards: dashboards.isLoading,
    functions: bricks.isLoading,
    links: bricks.isLoading,
  };
  const failed = {
    dashboards: dashboards.failed,
    functions: bricks.failed,
    links: bricks.failed,
  };
  const newActions = makes ? {} : newCategoryActions(scope);

  const shown = (category: SpotlightSearchType) =>
    query.trim() !== '' ||
    isLoading[category] ||
    failed[category] ||
    totals[category] > 0 ||
    newActions[category] !== undefined;
  const categories: SpotlightSearchType[] = categoryToShow
    ? [categoryToShow]
    : [
        pageCategory,
        ...SPOTLIGHT_CATEGORIES.filter((cat) => cat !== pageCategory),
      ].filter(shown);

  const limit =
    categoryToShow || spotlightResults === 'contextual'
      ? undefined
      : groupLimit(
          categories.filter((cat) => results[cat].length === 0).length
        );
  const limited = <T>(items: T[]) => (limit ? items.slice(0, limit) : items);

  const actions: Record<SpotlightSearchType, SpotlightResult[]> = {
    dashboards: limited(results.dashboards).map((data) =>
      buildDashboardAction(data, favoriteDashboards, scope)
    ),
    functions: limited(results.functions).map((data) =>
      buildFunctionAction(data, scope)
    ),
    links: limited(results.links).map((data) =>
      buildFunctionAction(data, scope)
    ),
  };

  return {
    groups: categories.map((category) => ({
      category,
      actions: actions[category],
    })),
    totals,
    isLoading,
    failed,
    newActions,
    brickTypes:
      brickCategory !== undefined
        ? bricks.types[CATEGORY_KINDS[brickCategory]]
        : undefined,
    refetch: () => {
      dashboards.refetch();
      bricks.refetch();
    },
  };
}

/**
 * How many results each group shows while the categories are shown together: more where some of
 * them have nothing to show, which leaves room for the rest.
 */
function groupLimit(emptyGroups: number): number {
  if (emptyGroups === 1) return BASE_LIMIT + 3;
  if (emptyGroups >= 2) return BASE_LIMIT + 5;
  return BASE_LIMIT;
}

/** The New buttons' actions, which open a new dagboard or a new Logic Brick in a new tab. */
function newCategoryActions(
  scope: Scope
): Partial<Record<SpotlightSearchType, () => void>> {
  return {
    dashboards: () =>
      window.open(
        scope.links.storedDashboard(
          scope.rootOrg,
          scope.privateBucket,
          NEW_PAGE_ID
        ),
        '_blank'
      ),
    functions: () =>
      window.open(scope.links.function(newFunctionPage(scope)), '_blank'),
  };
}

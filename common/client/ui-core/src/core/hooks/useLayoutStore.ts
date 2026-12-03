import { useLayoutEffect, useRef, type ComponentType } from 'react';
import { openSpotlight } from '@mantine/spotlight';
import type { DashboardEditMode } from '@microquant/model/dashboards/types/DashboardEditMode';
import { isEqual } from 'lodash-es';
import { create } from 'zustand';

import type { DataListProcessingType } from '../../dashboards/dashboards-page/components/data-list-processing/DataListProcessingTypes.ts';
import { isPhoneScreen } from '../../dashboards/edit-mode/edit-offered.ts';
import type { Size } from '../../dashboards/gridstack/gridsize-util.ts';
import {
  useLeftDrawer,
  useWide,
} from '../layouts/main-layout/drawers/drawer-store.ts';
import type { SpotlightSearchType } from '../overlays/spotlight/spotlight-context.ts';
import { useUserSettings } from '../user-settings/index.ts';
import { getIsMobile } from '../utils/getIsMobile.ts';

export interface LayoutStoreState {
  dashboardEditMode?: DashboardEditMode;
  /**
   * Whether the dagboard toolbar's Graph is on, which shows the graph out of edit mode
   * too, read-only. Edit mode's Graph turns it on and its Layout and Preview off, so it's as the
   * toolbar showed it when edit mode ends. A dagboard opens with the viewer's last choice, which
   * their browser keeps, or on the first run with the graph shown where there's room for the split.
   * 
   */
  dashboardGraphShown: boolean;
  /**
   * While Graph is on, whether the graph shows above the dagboard, split, or alone,
   * expanded, which the split's control toggles. Graph on reopens the graph as it was
   * closed, which each viewer keeps in their browser, and a phone has no split.
   */
  dashboardSplit: boolean;
  /**
   * The graph's share of the split, in percent, from 20 to 80, which each viewer keeps in their
   * browser
   */
  dashboardSplitSize: number;
  /**
   * Whether the dagboard's page is in its full view, which the toolbar's Full screen
   * button turns on: in the browser's full screen where it allows it, else in the window. There the
   * runtime graph shows the bricks' slots, which the compact view, how every dagboard opens, leaves
   * out.
   */
  dashboardFullView: boolean;
  dashboardLayout: 'auto' | Size;
  pageTitle: string;
  spotlightSearchType: SpotlightSearchType | null;
  /** The page's navbar, in the left drawer, under the main menu unless it's in the header's place */
  Navbar: ComponentType | null;
  /** The left drawer's width on a wide screen until the user resizes it, in pixels */
  navbarWidth: number;
  /** The width of the navbar's rail of icons, for a navbar that has one, as the app's sidebar */
  navbarRailWidth?: number;
  /**
   * Whether the header shows. A page that turns it off shows its navbar in its place, except on a
   * phone, or with the left drawer closed, where the header stays and its menu button opens the
   * navbar.
   */
  header: boolean;
  dataListProcessingType: DataListProcessingType;
}

interface LayoutStoreActions {
  setAppLayout: (appLayout: Partial<LayoutStoreState>) => void;
  setDashboardEditMode: (dashboardEditMode?: DashboardEditMode) => void;
  setDashboardGraphShown: (dashboardGraphShown: boolean) => void;
  /**
   * Keeps the viewer's choice of Graph on or off in the browser, which each dagboard opens with,
   * without changing what shows
   */
  keepDashboardGraphShown: (dashboardGraphShown: boolean) => void;
  /** Keeps the view in the browser, which Graph on reopens */
  setDashboardSplit: (dashboardSplit: boolean) => void;
  /** Clamps the size to 20–80 % and keeps it in the browser */
  setDashboardSplitSize: (dashboardSplitSize: number) => void;
  setDashboardFullView: (dashboardFullView: boolean) => void;
  setDashboardLayout: (
    dashboardLayout: LayoutStoreState['dashboardLayout']
  ) => void;
  setPageTitle: (pageTitle: string) => void;
  setSpotlightSearchType: (
    spotlightSearchType: SpotlightSearchType | null
  ) => void;
  openSpotlight: (SpotlightSearchType?: SpotlightSearchType | null) => void;
}

/** The graph's share of the split as it first opens, and after a double-click on its divider */
export const SPLIT_SIZE = 50;
export const MIN_SPLIT_SIZE = 20;
export const MAX_SPLIT_SIZE = 80;
/** Where the browser keeps the split's size */
export const SPLIT_SIZE_KEY = 'dagboard-split-size';

function clampSplitSize(size: number): number {
  return Math.min(MAX_SPLIT_SIZE, Math.max(MIN_SPLIT_SIZE, size));
}

// A frame whose storage is blocked keeps the size for the page only
function storedSplitSize(): number {
  try {
    const stored = Number(localStorage.getItem(SPLIT_SIZE_KEY));
    return stored ? clampSplitSize(stored) : SPLIT_SIZE;
  } catch {
    return SPLIT_SIZE;
  }
}

function storeSplitSize(size: number) {
  try {
    localStorage.setItem(SPLIT_SIZE_KEY, String(size));
  } catch {
    // kept for the page only
  }
}

/** Where the browser keeps whether the graph was last expanded, as Graph on reopens it */
export const GRAPH_EXPANDED_KEY = 'dagboard-graph-expanded';

function storedFlag(key: string): boolean | undefined {
  try {
    const stored = localStorage.getItem(key);
    return stored === null ? undefined : stored === 'true';
  } catch {
    return undefined;
  }
}

function storeFlag(key: string, flag: boolean) {
  try {
    localStorage.setItem(key, String(flag));
  } catch {
    // kept for the page only
  }
}

/** Where the toolbar's Graph offers Split: not on a phone, below 768 px */
export const SPLIT_OFFERED = '(min-width: 48em)';

/** Where the browser keeps whether Graph was last on, as each dagboard opens with it */
export const GRAPH_SHOWN_KEY = 'dagboard-graph-shown';

/**
 * Whether a dagboard opens with Graph on: never on a phone's screen, where a dagboard is only
 * read; elsewhere as the viewer last left it, or, on the first run, where there's room for the
 * split
 */
export function openingGraphShown(): boolean {
  if (isPhoneScreen()) {
    return false;
  }
  const stored = storedFlag(GRAPH_SHOWN_KEY);
  if (stored !== undefined) {
    return stored;
  }
  try {
    return window.matchMedia(SPLIT_OFFERED).matches;
  } catch {
    return false;
  }
}

const initialState: LayoutStoreState = {
  dashboardEditMode: undefined,
  dashboardGraphShown: false,
  dashboardSplit: true,
  dashboardSplitSize: SPLIT_SIZE,
  dashboardFullView: false,
  dashboardLayout: 'auto',
  pageTitle: '',
  spotlightSearchType: null,
  dataListProcessingType: null,
  Navbar: null,
  navbarWidth: 335,
  navbarRailWidth: undefined,
  header: true,
};

// As a page starts, and after it, so a dagboard's first paint shows Graph as it opens
const startingState = (): LayoutStoreState => ({
  ...initialState,
  dashboardGraphShown: openingGraphShown(),
});

const useLayoutStore = create<LayoutStoreState & LayoutStoreActions>((set) => ({
  ...startingState(),
  dashboardSplit: !storedFlag(GRAPH_EXPANDED_KEY),
  dashboardSplitSize: storedSplitSize(),
  setAppLayout: (appLayout) => set(() => ({ ...appLayout })),
  setDashboardEditMode: (dashboardEditMode) =>
    set((state) =>
      // A phone's screen doesn't turn edit mode on, whatever asks; edit mode already on, from
      // before the window narrowed, still switches between the layout and the graph, and off
      state.dashboardEditMode === undefined &&
      dashboardEditMode !== undefined &&
      isPhoneScreen()
        ? state
        : {
            dashboardEditMode,
            dashboardGraphShown:
              dashboardEditMode === undefined
                ? state.dashboardGraphShown
                : dashboardEditMode === 'graph',
          }
    ),
  setDashboardGraphShown: (dashboardGraphShown) =>
    set(() => ({ dashboardGraphShown })),
  keepDashboardGraphShown: (dashboardGraphShown) =>
    storeFlag(GRAPH_SHOWN_KEY, dashboardGraphShown),
  setDashboardSplit: (dashboardSplit) => {
    storeFlag(GRAPH_EXPANDED_KEY, !dashboardSplit);
    set(() => ({ dashboardSplit }));
  },
  setDashboardSplitSize: (size) => {
    const dashboardSplitSize = clampSplitSize(Math.round(size * 10) / 10);
    storeSplitSize(dashboardSplitSize);
    set(() => ({ dashboardSplitSize }));
  },
  setDashboardFullView: (dashboardFullView) =>
    set(() => ({ dashboardFullView })),
  setDashboardLayout: (dashboardLayout) => set(() => ({ dashboardLayout })),
  setPageTitle: (pageTitle) => set(() => ({ pageTitle })),
  setSpotlightSearchType: (spotlightSearchType) => {
    set(() => ({ spotlightSearchType }));
  },
  openSpotlight: (spotlightSearchType) => {
    if (spotlightSearchType) {
      set(() => ({ spotlightSearchType }));
    }
    openSpotlight();
  },
}));

export default useLayoutStore;

/**
 * Whether the header shows: unless the page turned it off, and always on a phone, and while the
 * navbar in its place is closed, for the menu button at its start, except in the dagboard's
 * full view, where the toolbar has it.
 */
export function useHeaderShown(): boolean {
  const header = useLayoutStore((state) => state.header);
  const hasNavbar = useLayoutStore((state) => state.Navbar !== null);
  const fullView = useLayoutStore((state) => state.dashboardFullView);
  const leftClosed = useLeftDrawer((drawer) => drawer.state === 'closed');
  const wide = useWide();
  return header || !wide || (hasNavbar && leftClosed && !fullView);
}

/**
 * Whether the header holds a list page's search and controls, such as the Dagboards page's: a
 * page's own header does, but for on a phone, while a page that shows its navbar in place of the
 * header has none there at any width. Where the header doesn't hold them, the page shows them.
 */
export function useListControlsInHeader(): boolean {
  const header = useLayoutStore((state) => state.header);
  return header && !getIsMobile();
}

/**
 * Initializes and synchronizes the application's layout store with the provided layout configuration.
 *
 * This hook updates the layout state using the `appLayout` object. It compares the current layout with the new one,
 * and if they differ, updates the layout store. If the user settings' `spotlightResults` is not "contextual",
 * the `spotlightSearchType` property is omitted from the applied layout.
 *
 * On cleanup (when the component unmounts), the hook resets the specified layout fields to their initial values,
 * Graph's as the next dagboard opens with it.
 * @example
 * In a component:
 * useInitializedLayoutStore(
 *   { pageTitle: 'Dashboard', spotlightSearchType: 'global' },
 *   ['pageTitle']
 * );
 */
export function useInitializedLayoutStore(
  appLayout: Partial<LayoutStoreState>,
  cleanupLayoutFields: (keyof LayoutStoreState)[] = []
) {
  const ref = useRef<Partial<LayoutStoreState | null>>(null);
  const setAppLayout = useLayoutStore((state) => state.setAppLayout);
  const { data: spotlightResults } = useUserSettings((s) => s.spotlightResults);

  // Before the first paint, so the page shows as it opens, as a dagboard with its graph
  useLayoutEffect(() => {
    if (ref.current == null || !isEqual(ref.current, appLayout)) {
      ref.current = appLayout;
      let modifiedLayout = {};

      if (spotlightResults === 'contextual') {
        modifiedLayout = appLayout;
      } else {
        const { spotlightSearchType: _spotlightSearchType, ...rest } = appLayout;
        modifiedLayout = {
          ...rest,
        };
      }
      setAppLayout(modifiedLayout);
    }

    return () => {
      ref.current = null;

      const starting = startingState();
      const cleanupLayout = cleanupLayoutFields.reduce(
        (acc, field) => ({
          ...acc,
          [field]: starting[field],
        }),
        {}
      );
      setAppLayout(cleanupLayout);
    };
  }, [appLayout, cleanupLayoutFields, setAppLayout, spotlightResults]);
}

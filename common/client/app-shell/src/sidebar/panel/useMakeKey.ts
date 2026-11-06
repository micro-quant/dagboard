// The key N, which opens Make's dialog, as Make's button does.
import { useHotkeys } from '@mantine/hooks';
import useLayoutStore from '@microquant/ui-core/core/hooks/useLayoutStore.ts';
import { typesToSearch } from '@microquant/ui-core/dashboards/dashboards-page/components/data-list-processing/hooks/useDashboardsPageKeybindings.ts';
import { OVER_THE_PAGE } from '@microquant/ui-core/dashboards/toolbar/useFullView.ts';
import { inCodeEditor } from '@microquant/ui-kit/core/utils/code-editor.ts';
import { openMakeDialog } from '../../make/make.ts';

/**
 * N opens Make's dialog when the focus isn't in a field or a code editor. Not
 * over a dialog, a menu or a list, which would stay open over Make's, nor in the dagboard's
 * full view, which hides the sidebar, nor on a page that types the letters into its search, as the
 * Dagboards page does.
 */
export function useMakeKey() {
  const fullView = useLayoutStore((state) => state.dashboardFullView);
  useHotkeys([
    [
      'n',
      (event) => {
        if (fullView || typesToSearch() || inCodeEditor(event) || document.querySelector(OVER_THE_PAGE)) return;
        event.preventDefault();
        openMakeDialog();
      },
      { preventDefault: false },
    ],
  ]);
}

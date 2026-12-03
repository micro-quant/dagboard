import { t } from '@microquant/model/core/i18n/locale';
import { useMemo } from 'react';
import { createStyles } from '@mantine/emotion';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import {
  DAGBOARD_FUNCTION_ICON,
  DAGBOARD_INPUT_ICON,
  DAGBOARD_VIZ_ICON,
  LINK_BRICK_ICON,
} from '@microquant/ui-kit/core/utils/constants.ts';
import { useSearch } from '@tanstack/react-router';
import { useContextMenu } from 'mantine-contextmenu';

import useLayoutStore from '../../core/hooks/useLayoutStore.ts';
import { useShellSlotsIfAny } from '../../core/layouts/main-layout/ShellSlots.tsx';
import useReportModeControls from '../components/print-mode/hooks/useReportModeControls.ts';
import { useEditOffered } from '../edit-mode/edit-offered.ts';
import { useNewFunctionWidget } from '../edit-mode/node/function/useNewFunctionWidget.tsx';
import { useNewInputWidget } from '../edit-mode/node/input-widget/useNewInputWidget.tsx';
import { useNewVizWidget } from '../edit-mode/node/viz-widget/useNewVizWidget.tsx';
import type { Size } from '../gridstack/gridsize-util.ts';
import { useDagboardSettings } from '../input-panel/useDagboardSettings.tsx';
import { useViewOnly } from '../providers/ViewOnlyContext.ts';
import { openShareDialog } from '../toolbar/share-dialog.ts';

const useStyles = createStyles((theme) => ({
  contextMenuRoot: {
    borderRadius: theme.radius.md,
  },
  contextMenuItem: {
    padding: theme.spacing.xs,
    '&:hover': {
      backgroundColor: 'var(--mantine-color-default-hover)',
    },
  },
  scrollArea: {
    '& > div > div': {
      height: '100%',
      width: '100%',
      maxWidth: '100%',
    },
  },
}));

export type ContextMenuOption =
  | {
      key: string;
      icon: React.ReactNode;
      title: string;
      onClick: () => void;
      disabled?: boolean;
      color?: string;
      /** option will display if condition is true */
      condition: boolean;
    }
  | { key: string; id: 'divider'; condition: boolean };

/**
 * A field that takes text, whose own menu, the browser's, has Cut, Copy, Paste and the spelling's
 * suggestions, which the dagboard's would hide
 */
function isTextField(element: EventTarget | null): boolean {
  return (
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLElement && element.isContentEditable) ||
    (element instanceof HTMLInputElement &&
      !['button', 'checkbox', 'radio', 'submit', 'reset'].includes(element.type))
  );
}

const useDashboardContextMenu = (additionalOptions?: ContextMenuOption[]) => {
  // ** global state ** //
  const { classes } = useStyles();
  const { layout } = useSearch({
    strict: false,
  }) as { layout: Size | undefined };

  const { showContextMenu } = useContextMenu();
  const viewOnly = useViewOnly();
  const editOffered = useEditOffered();

  const openDagboardSettings = useDagboardSettings();
  const openNewInputWidget = useNewInputWidget();
  const openNewFunctionModal = useNewFunctionWidget('logic');
  const openNewLinkModal = useNewFunctionWidget('link');
  const openNewVizWidgetModal = useNewVizWidget();

  const isLayoutMode = useLayoutStore(
    (state) => state.dashboardEditMode === 'layout'
  );
  const isGraphMode = useLayoutStore(
    (state) => state.dashboardEditMode === 'graph'
  );
  const isViewMode = useLayoutStore(
    (state) => state.dashboardEditMode === undefined
  );
  const isEditMode = isLayoutMode || isGraphMode;
  const isReportMode = layout === 'report';
  const setDashboardEditMode = useLayoutStore(
    (state) => state.setDashboardEditMode
  );

  const { exitReportMode } = useReportModeControls();
  const hasShareTab = useShellSlotsIfAny().shareTab !== undefined;

  // ** local state ** //
  const baseMenuOptions: ContextMenuOption[] = useMemo(
    () => [
      {
        key: 'edit-dashboard',
        icon: <CustomIcon icon="tabler:edit" size="sm" />,
        title: t('Edit Dashboard'),
        onClick: () => {
          exitReportMode();
          setDashboardEditMode('layout');
        },
        // Not on a phone, where a long-press turned edit mode on by accident
        condition: editOffered && (isViewMode || isReportMode),
      },
      {
        key: 'view-dashboard',
        icon: <CustomIcon icon="tabler:eye" size="sm" />,
        title: t('View Dashboard'),
        onClick: () => {
          exitReportMode();
          setDashboardEditMode(undefined);
        },
        condition: isEditMode || isReportMode,
      },
      // Share, on its PDF tab, the one way to a PDF and to the report and its layout, which
      // studio, with no toolbar, has here; or, for an edition with a share tab, on the tab opened
      // last, else the edition's
      {
        key: 'share',
        icon: <CustomIcon icon="tabler:share" size="sm" />,
        title: t('Share…'),
        onClick: () => openShareDialog(hasShareTab ? undefined : 'pdf'),
        // Not on a phone's screen, where the dagboard is only read
        condition: editOffered,
      },
      {
        key: 'print-divider',
        id: 'divider',
        condition: editOffered,
      },
      {
        key: 'new-input',
        icon: <CustomIcon icon={DAGBOARD_INPUT_ICON} size="sm" />,
        title: t('Add Input Brick'),
        onClick: () => openNewInputWidget(),
        condition: isLayoutMode || isGraphMode,
      },
      {
        key: 'new-function',
        icon: <CustomIcon icon={DAGBOARD_FUNCTION_ICON} size="sm" />,
        title: t('Add Logic Brick'),
        onClick: () => openNewFunctionModal(),
        condition: isLayoutMode || isGraphMode,
      },
      // A Logic Brick that is an API or data client, as the + menu has it
      {
        key: 'new-link',
        icon: <CustomIcon icon={LINK_BRICK_ICON} size="sm" />,
        title: t('Add Link Brick'),
        onClick: () => openNewLinkModal(),
        condition: isLayoutMode || isGraphMode,
      },
      {
        key: 'new-viz',
        icon: <CustomIcon icon={DAGBOARD_VIZ_ICON} size="sm" />,
        title: t('Add Viz Brick'),
        onClick: () => openNewVizWidgetModal(),
        condition: isLayoutMode || isGraphMode,
      },
      {
        key: 'divider-settings',
        id: 'divider',
        condition: isLayoutMode || isGraphMode,
      },
      {
        key: 'dashboard-settings',
        icon: <CustomIcon icon="tabler:settings" size="sm" />,
        title: t('Dagboard settings…'),
        onClick: openDagboardSettings,
        condition: isLayoutMode || isGraphMode,
      },
    ],
    [
      editOffered,
      isGraphMode,
      isLayoutMode,
      isViewMode,
      isEditMode,
      isReportMode,
      setDashboardEditMode,
      openNewInputWidget,
      openNewFunctionModal,
      openNewLinkModal,
      openNewVizWidgetModal,
      openDagboardSettings,
      exitReportMode,
      hasShareTab,
    ]
  );

  // ** local vars ** //
  const resolvedMenuOptions = useMemo(() => {
    const additionalResolved = (additionalOptions || []).filter(
      (opt) => opt.condition === true
    );
    const baseResolved = baseMenuOptions.filter(
      (opt) => opt.condition === true
    );
    return [...additionalResolved, ...baseResolved];
  }, [baseMenuOptions, additionalOptions]);

  // ** handlers ** //

  // A page that only shows the dagboard opens no menu, and the browser's own shows, nor does a
  // menu with nothing in it, as on a phone's screen out of edit mode, where the dagboard is only read
  return () => {
    if (viewOnly || resolvedMenuOptions.every((opt) => 'id' in opt)) {
      return undefined;
    }
    const show = showContextMenu(resolvedMenuOptions, {
      classNames: {
        root: classes.contextMenuRoot,
        item: classes.contextMenuItem,
      },
    });
    // Only for a right-click or long-press on the element itself: React bubbles one in a drawer,
    // a modal or a popover rendered under it, such as the run details, through the tree though it
    // isn't inside it in the page, and there the browser's own menu shows. In a text field, such
    // as an Input Brick's, the browser's own menu shows too
    return (event: React.MouseEvent) => {
      if (
        (event.target instanceof Node &&
          !event.currentTarget.contains(event.target)) ||
        isTextField(event.target)
      ) {
        return;
      }
      show(event);
    };
  };
};
export default useDashboardContextMenu;

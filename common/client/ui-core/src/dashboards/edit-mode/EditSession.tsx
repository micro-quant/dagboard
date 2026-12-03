import { t } from '@microquant/model/core/i18n/locale';
import { memo, useEffect, useRef } from 'react';
import { useWindowEvent } from '@mantine/hooks';
import { openContextModal } from '@mantine/modals';
import { openConfirmModal } from '@microquant/ui-kit/core/common/modals/useConfirmModal.tsx';
import { shortcutLetter } from '@microquant/ui-kit/core/utils/layout-keys.ts';
import {
  ALERT_ICON,
  NEW_PAGE_ID,
  RESET_ICON,
} from '@microquant/ui-kit/core/utils/constants.ts';

import useAppRouter from '../../core/hooks/useAppRouter.tsx';
import useLayoutStore from '../../core/hooks/useLayoutStore.ts';
import { useScope } from '../../core/tenant/TenantProvider.tsx';
import useDashboardDeleter from '../hooks/useDashboardDeleter.ts';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';
import { useDagboardMenuStore } from './dagboard-menu.ts';
import { useSaveDashboard } from './dashboard/useSaveDashboard.tsx';
import { useHasUnsavedChanges } from './UnsavedChanges.tsx';

/**
 * Editing a dagboard in place, with no edit bar: Ctrl/⌘+S saves it while it has unsaved
 * changes, and Ctrl/⌘+Z reverts its last change, outside a text field, whose typing it undoes as
 * usual; leaving edit mode with changes computes them, so the dagboard shows as it will be saved,
 * its preview; and the main menu gets Reset and Delete dagboard while the page is open.
 */
function EditSession() {
  // ** global state ** //
  const editing = useLayoutStore(
    (state) => state.dashboardEditMode !== undefined
  );
  const hasChanges = useHasUnsavedChanges();
  const save = useSaveDashboard();
  const previewChanges = useDagboardContext((s) => s.previewChanges);
  const isDirty = useDagboardContext((s) => s.isDirty);
  const discardChanges = useDagboardContext((s) => s.discardChanges);
  const dashboardId = useDagboardContext((s) => s.dashboard.id);
  const org = useDagboardContext((s) => s.dashboard.org);
  const bucket = useDagboardContext((s) => s.dashboard.bucket);
  const { mutateAsync: deleteDashboard } = useDashboardDeleter();
  const { push } = useAppRouter();
  const scope = useScope();
  const changeCount = useDagboardContext((s) => s.changeCount);
  const revertChange = useDagboardContext((s) => s.revertChange);

  // ** local state ** //
  const wasEditing = useRef(editing);

  // This is needed to show the preview as edit mode ends with changes, however it ends: the
  // toolbar's Edit, the menus, a report's close or a print
  useEffect(() => {
    if (wasEditing.current && !editing && changeCount > 0) {
      previewChanges();
    }
    wasEditing.current = editing;
  }, [editing, changeCount, previewChanges]);

  // Ctrl/⌘+S saves, in an input too, and never saves the page as the browser would
  useWindowEvent('keydown', (event) => {
    if (isSaveKey(event)) {
      event.preventDefault();
      if (hasChanges && !document.querySelector('.mantine-Modal-content')) {
        save();
      }
    }
  });

  // Ctrl/⌘+Z reverts the last change while Edit is on, except where the focus types, such as a
  // field or the code editor, whose own undo it stays, and under a dialog
  useWindowEvent('keydown', (event) => {
    if (!editing || !isRevertKey(event) || event.defaultPrevented) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (
      target?.isContentEditable ||
      target?.closest?.('input, textarea, select, [role="textbox"], .monaco-editor') ||
      document.querySelector('.mantine-Modal-content')
    ) {
      return;
    }
    event.preventDefault();
    revertChange();
  });

  // This is needed to give the main menu the dagboard's Reset and Delete dagboard while it's open
  useEffect(() => {
    const home = `${scope.links.home(scope.rootOrg)}?f`;
    useDagboardMenuStore.setState({
      menu: {
        reset: isDirty
          ? () =>
              openConfirmModal({
                title: t('Reset dagboard'),
                onConfirm: discardChanges,
                alert: {
                  title: t("This can't be undone."),
                  text: t(
                    'This will reset the dagboard to its last saved state, with its inputs.'
                  ),
                  color: 'orange',
                  icon: ALERT_ICON,
                },
                confirmBtn: {
                  label: t('Reset'),
                  color: 'orange',
                  icon: RESET_ICON,
                },
              })
          : undefined,
        remove:
          dashboardId === NEW_PAGE_ID
            ? undefined
            : () =>
                openContextModal({
                  modal: 'DeletionModal',
                  title: t('Delete {name}', { name: dashboardId }),
                  withCloseButton: false,
                  innerProps: {
                    message: t('This will delete the dagboard "{name}".', {
                      name: dashboardId,
                    }),
                    subtitle: t("This can't be undone"),
                    confirmButtonText: t('Delete'),
                    onDelete: () =>
                      deleteDashboard({ org, bucket, dashboardId }).then(() =>
                        push(home)
                      ),
                  },
                }),
      },
    });
    return () => useDagboardMenuStore.setState({ menu: undefined });
  }, [
    isDirty,
    discardChanges,
    dashboardId,
    org,
    bucket,
    deleteDashboard,
    push,
    scope,
  ]);

  return null;
}

export default memo(EditSession);

/** Ctrl/⌘+S, which the edit session takes as Save, on any layout. */
const isSaveKey = (event: KeyboardEvent) =>
  (event.ctrlKey || event.metaKey) &&
  !event.altKey &&
  shortcutLetter(event) === 's';

/** Ctrl/⌘+Z, which the edit session takes as Revert, on any layout, and not Ctrl/⌘+Shift+Z, a redo */
const isRevertKey = (event: KeyboardEvent) =>
  (event.ctrlKey || event.metaKey) &&
  !event.altKey &&
  !event.shiftKey &&
  shortcutLetter(event) === 'z';

/**
 * Ctrl/⌘+S on a page that only shows the dagboard, which has no edit session: it saves nothing,
 * since there's nothing to save there, and never the page, as the browser would.
 */
export function ViewOnlySaveKey() {
  useWindowEvent('keydown', (event) => {
    if (isSaveKey(event)) {
      event.preventDefault();
    }
  });
  return null;
}

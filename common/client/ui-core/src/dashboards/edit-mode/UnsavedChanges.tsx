import { t } from '@microquant/model/core/i18n/locale';
import { memo } from 'react';
import { Box, Button, Group, Text, Tooltip, VisuallyHidden } from '@mantine/core';
import { openConfirmModal } from '@microquant/ui-kit/core/common/modals/useConfirmModal.tsx';

import useLayoutStore from '../../core/hooks/useLayoutStore.ts';
import { shortcutKeys } from '../../core/overlays/shortcut-keys.ts';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';
import { useLastingFocusChecks } from '../../core/utils/menu-focus.ts';
import { keepFocusInToolbar } from './dashboard/toolbar-focus.ts';
import { useSaveDashboard } from './dashboard/useSaveDashboard.tsx';

/**
 * Whether the dagboard has unsaved changes to show: in edit mode, any it has, as the edit
 * footer's Reset showed; out of it, those made in edit mode, which the preview shows, and those
 * made to the dagboard's settings, whose dialog opens in view mode too. An input changed while
 * viewing the dagboard is no change to save on its own.
 */
export function useHasUnsavedChanges(): boolean {
  const editing = useLayoutStore(
    (state) => state.dashboardEditMode !== undefined
  );
  return useDagboardContext((s) => s.isDirty && (editing || s.changeCount > 0));
}

/**
 * Puts the dagboard back as it was saved, once the user agrees where there's more than
 * one change to lose.
 */
function useDiscardChanges() {
  const discardChanges = useDagboardContext((s) => s.discardChanges);
  const changeCount = useDagboardContext((s) => s.changeCount);
  const keepFocus = useLastingFocusChecks();

  // The changes' Discard goes with them
  const discard = () => {
    discardChanges();
    keepFocus(keepFocusInToolbar);
  };

  return () => {
    if (changeCount <= 1) {
      discard();
      return;
    }
    openConfirmModal({
      title: t('Discard changes'),
      onConfirm: discard,
      alert: {
        title: t("This can't be undone"),
        text: t(
          'The dagboard has {count} unsaved changes. Discarding them puts it back as it was saved.',
          { count: changeCount }
        ),
        color: 'red',
        icon: 'tabler:exclamation-circle',
      },
      confirmBtn: {
        label: t('Discard changes'),
        color: 'red',
        icon: 'tabler:arrow-back-up',
      },
    });
  };
}

/** The keys that Revert's tooltip names: Ctrl+Z, or ⌘Z on a Mac */
export const REVERT_SHORTCUT = '⌘ + Z';

/**
 * The toolbar's "Unsaved changes", at the right of its breadcrumb once the dagboard has a
 * change: Revert, while Edit is on, which undoes the last change, as Ctrl/⌘+Z does, Discard, and
 * Save, which opens the dialog that saves it, as Ctrl/⌘+S does. It stays in every mode, and once
 * Edit is off, while the dagboard shows its changes as they will be saved.
 * `narrow`: the words only for a screen reader, as on a phone.
 */
function UnsavedChanges({ narrow = false }: { narrow?: boolean }) {
  // ** global state ** //
  const shown = useHasUnsavedChanges();
  const save = useSaveDashboard();
  const discard = useDiscardChanges();
  const editing = useLayoutStore(
    (state) => state.dashboardEditMode !== undefined
  );
  const revertible = useDagboardContext((s) => s.revertible > 0);
  const revertChange = useDagboardContext((s) => s.revertChange);

  if (!shown) {
    return null;
  }
  const label = t('Unsaved changes');
  return (
    <Group
      gap={6}
      wrap="nowrap"
      mih={32}
      pl={12}
      pr={4}
      role="group"
      aria-label={label}
      className="display-none-during-browser-print"
      data-tour="dagboard-unsaved"
      style={{
        flexShrink: 0,
        borderRadius: 999,
        border: '1px solid var(--mantine-color-default-border)',
        background: 'var(--mantine-color-body)',
      }}
    >
      <Box
        w={7}
        h={7}
        aria-hidden
        style={{
          flexShrink: 0,
          borderRadius: 999,
          background: 'var(--mantine-primary-color-filled)',
        }}
      />
      {narrow ? (
        <VisuallyHidden>{label}</VisuallyHidden>
      ) : (
        <Text fz={13} style={{ whiteSpace: 'nowrap' }}>
          {label}
        </Text>
      )}
      {editing && revertible && (
        <Tooltip
          label={t('Revert the last change ({keys})', {
            keys: shortcutKeys(REVERT_SHORTCUT).join('+'),
          })}
          openDelay={500}
        >
          <Button
            size="compact-xs"
            radius="xl"
            variant="subtle"
            color="gray"
            c="var(--mantine-color-text)"
            onClick={revertChange}
            data-tour="dagboard-unsaved-revert"
          >
            {t('Revert')}
          </Button>
        </Tooltip>
      )}
      <Button
        size="compact-xs"
        radius="xl"
        variant="subtle"
        color="gray"
        c="var(--mantine-color-text)"
        onClick={discard}
        data-tour="dagboard-unsaved-discard"
      >
        {t('Discard')}
      </Button>
      <Button
        size="compact-xs"
        radius="xl"
        onClick={save}
        data-tour="save-dashboard-button"
      >
        {t('Save')}
      </Button>
    </Group>
  );
}

export default memo(UnsavedChanges);

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Anchor, Box, Group, Text } from '@mantine/core';
import { openContextModal } from '@mantine/modals';
import type {
  CommonFormProps,
  FormVariable,
} from '@microquant/ui-kit/core/common/CommonForm/CommonForm.types.ts';
import { t } from '@microquant/model/core/i18n/locale';
import { openConfirmModal } from '@microquant/ui-kit/core/common/modals/useConfirmModal.tsx';
import CustomButton from '@microquant/ui-kit/core/custom/CustomButton.tsx';
import { CustomGroup } from '@microquant/ui-kit/core/custom/CustomGroup.tsx';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import {
  notifyError,
  notifySuccess,
} from '@microquant/ui-kit/core/utils/notification-utils.tsx';
import { isEqual } from 'lodash-es';

import { CommonForm } from '../common/CommonForm/CommonForm.tsx';
import { useShellSlots } from '../layouts/main-layout/ShellSlots.tsx';
import { useSettingsLeaveStore } from '../user-settings/settings-leave.ts';
import {
  appearanceEditorWords,
  useAppearanceEditorStore,
} from './appearance-editor.ts';
import {
  useAppearanceStore,
  useDefaultAppearance,
} from './AppearanceProvider.tsx';
import { defaultValuesOf } from './default-values.ts';
import { appearanceToFormFields } from './hooks/converter/appearanceToFormFields.ts';

// Read-only, for an edition that doesn't say who can edit
const useCannotEditAppearance = () => false;

// Over the Settings dialog, whose z-index is 202
const OVER_SETTINGS = 203;

/**
 * The appearance's editor, in Settings' Appearance: its form, which changes the app as the
 * user edits, with Save and Revert Defaults. Read-only for a user the edition doesn't let edit it.
 * Back, another section and closing Settings ask first while there are changes, which they discard.
 */
export function AppearanceEditor() {
  // ** global state ** //
  const { useCanEditAppearance = useCannotEditAppearance } = useShellSlots();
  const { fields } = useDefaultAppearance();
  const resetAppearance = useAppearanceStore((s) => s.reset);
  const values = useAppearanceStore((s) => s.state);
  const isDirtyValues = useAppearanceStore((s) => s.isDirty);
  const initialValues = useAppearanceStore((s) => s._initialState);
  // The form again each time the store's state is replaced from outside it, as by a reset, a save
  // or a reload: its colour fields and sliders keep the value they mounted with
  const [form, setForm] = useState({ of: initialValues, key: 0 });
  if (form.of !== initialValues) {
    setForm({ of: initialValues, key: form.key + 1 });
  }
  const isDirtyDefaults = useMemo(
    () => !isEqual(initialValues, defaultValuesOf(fields)),
    [initialValues, fields]
  );

  const saveAppearance = useAppearanceStore((s) => s.save);
  const deleteAppearance = useAppearanceStore((s) => s.delete);

  const updateAppearance = useAppearanceStore((s) => s.update);

  const canEditAppearance = useCanEditAppearance();

  // ** handlers ** //
  const openDeletionModal = () => {
    openContextModal({
      modal: 'DeletionModal',
      title: t('Reset the appearance'),
      zIndex: OVER_SETTINGS,
      innerProps: {
        message: t('Deletes the saved appearance and restores the defaults.'),
        subtitle: t("This can't be undone"),
        confirmButtonText: t('Delete'),
        confirmInputText: 'DELETE',
        // Closes at once, and says how the reset went, as a save does, so that a screen reader
        // hears it worked: the form remounts to show the defaults, which says nothing itself
        onDelete: () => {
          deleteAppearance()
            .then(() => notifySuccess(t('Appearance reset to the defaults')))
            .catch(() => {
              notifyError(t("Couldn't reset the appearance"), t('Try again.'));
            });
        },
      },
    });
  };

  // Discards the changes, asking first, then goes
  const leave = useCallback(
    (go: () => void) => {
      if (!isDirtyValues) {
        go();
        return;
      }
      openConfirmModal({
        title: t('Unsaved changes'),
        zIndex: OVER_SETTINGS,
        onConfirm: () => {
          resetAppearance();
          go();
        },
        alert: {
          title: t("This can't be undone"),
          text: t('Close and discard the unsaved changes?'),
          color: 'red',
          icon: 'tabler:exclamation-circle',
        },
        confirmBtn: {
          label: t('Discard changes'),
          color: 'red',
          icon: 'tabler:arrow-back-up',
        },
      });
    },
    [isDirtyValues, resetAppearance]
  );

  // ** effects ** //
  useEffect(() => {
    useSettingsLeaveStore.setState({ leave });
    return () => useSettingsLeaveStore.setState({ leave: undefined });
  }, [leave]);

  // Closed with Settings, by any way, it keeps no changes, and Appearance opens at its own settings.
  // In development, React's StrictMode runs this cleanup once right after the editor mounts, then
  // mounts the same editor again, with its refs: that second mount puts back whether it was open,
  // so the editor stays open. A real unmount never mounts the same editor again, so it closes.
  const closedOpen = useRef<boolean | undefined>(undefined);
  useEffect(() => {
    if (closedOpen.current !== undefined) {
      useAppearanceEditorStore.setState({ editing: closedOpen.current });
      closedOpen.current = undefined;
    }
    return () => {
      closedOpen.current = useAppearanceEditorStore.getState().editing;
      resetAppearance();
      useAppearanceEditorStore.setState({ editing: false });
    };
  }, [resetAppearance]);

  return (
    <Box data-testid="appearance-editor">
      <Group gap="xs" mb="md" wrap="nowrap">
        <Anchor
          component="button"
          type="button"
          size="sm"
          onClick={() =>
            leave(() => useAppearanceEditorStore.setState({ editing: false }))
          }
        >
          {t('Appearance')}
        </Anchor>
        <Text size="sm" c="dimmed">
          /
        </Text>
        <Text size="sm" fw={500}>
          {appearanceEditorWords(fields).label}
        </Text>
      </Group>
      <CommonForm
        key={form.key}
        // values type is infered from fields, but in this case fields is dynamic, hence it is a CommonFormProp, of FormVariable[]
        values={values as CommonFormProps<FormVariable[]>['values']}
        fields={appearanceToFormFields(fields, {
          '*': !canEditAppearance,
        })}
        onDataChange={(newValues) => {
          updateAppearance((prev) => ({ ...prev, ...newValues }));
        }}
        onSubmit={() => {
          saveAppearance()
            .then(() => {
              notifySuccess(t('Appearance saved'));
            })
            .catch(() => {
              notifyError(t("Couldn't save the appearance"), t('Try again.'));
            });
        }}
        isDirty={isDirtyValues}
        renderSubmitButton={({ SubmitButton }) => (
          <CustomGroup
            clamped
            pt="md"
            sx={{
              '& > *': {
                minWidth: 'fit-content',
                flex: 1,
              },
            }}
          >
            {SubmitButton}

            <CustomButton
              color="red"
              leftIcon={<CustomIcon icon="tabler:arrow-back-up" />}
              disabled={!canEditAppearance || !isDirtyDefaults}
              onClick={openDeletionModal}
            >
              {t('Reset to defaults')}
            </CustomButton>
          </CustomGroup>
        )}
      />
    </Box>
  );
}

import { t } from '@microquant/model/core/i18n/locale';
import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  Alert,
  Box,
  Group,
  Loader,
  Popover,
  Stack,
  Text,
  VisuallyHidden,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import type { ContextModalProps } from '@mantine/modals';

import CustomButton from '../../custom/CustomButton.tsx';
import { CustomGroup } from '../../custom/CustomGroup.tsx';
import CustomIcon from '../../custom/CustomIcon.tsx';
import CustomTextInput from '../../custom/CustomTextInput.tsx';
import { tNodes } from '../../i18n/useT.ts';

// How long the popover that says a copy worked, or didn't, stays
const COPY_POPOVER_MS = 2000;

interface DeletionModalProps {
  subtitle?: string;
  message: string;
  confirmButtonText: string;
  confirmInputText?: string;
  onDelete: () => Promise<void> | void;
  onCancel?: () => void;
}

export function DeletionModal({
  context,
  id,
  innerProps,
}: ContextModalProps<DeletionModalProps>) {
  // ** props ** //
  const {
    subtitle,
    message,
    confirmButtonText,
    // confirmInputText,
    onDelete,
    onCancel,
  } = innerProps;
  const confirmInputText = t('Delete');

  // ** local state ** //
  const [copyPopoverOpen, setCopyPopoverOpen] = useState<boolean>(false);
  const [copyPopoverResponse, setCopyPopoverResponse] = useState<
    'success' | 'failure' | null
  >(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  // The wait that closes the copy's popover, cleared if the dialog goes first, as it does when
  // the word is copied, pasted and the delete confirmed within the wait
  const copyPopoverTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(copyPopoverTimer.current), []);
  const closeCopyPopoverLater = () => {
    window.clearTimeout(copyPopoverTimer.current);
    copyPopoverTimer.current = window.setTimeout(
      () => setCopyPopoverOpen(false),
      COPY_POPOVER_MS
    );
  };
  const form = useForm({
    initialValues: { text: '' },
    validate: {
      text: (value) => (value === confirmInputText ? null : t('Invalid')),
    },
  });

  // ** handlers ** //
  const handleSubmit = () => {
    setIsDeleting(true);
    try {
      const deleteFn = onDelete();
      if (deleteFn instanceof Promise) {
        deleteFn
          .then(() => {
            context.closeModal(id);
          })
          .catch((err: unknown) => {
            setIsDeleting(false);
            setErrorMsg(failureMessage(err) || t('Failed to delete'));
          });
      } else {
        setIsDeleting(false);
        context.closeModal(id);
      }
    } catch (err) {
      setIsDeleting(false);
      setErrorMsg(failureMessage(err) || t('Failed to delete'));
    }
  };

  const handleCancel = () => {
    onCancel?.();
    context.closeModal(id);
  };
  return (
    <Stack>
      <Alert
        color="red"
        title={subtitle}
        icon={<CustomIcon icon="tabler:alert-triangle" color="red" size="md" />}
        sx={(theme) => ({
          borderRadius: 0,
          margin: `0 -${theme.spacing.md} 0 -${theme.spacing.md}`,
        })}
      >
        {message}
      </Alert>
      <form onSubmit={form.onSubmit(handleSubmit)}>
        <Stack
          sx={{
            '& .mantine-InputWrapper-label': {
              display: 'flex',
              alignItems: 'center',
              gap: '2px',
            },
          }}
        >
          <CustomTextInput
            ref={inputRef}
            data-autofocus
            label={
              <CustomLabel
                copyPopoverOpen={copyPopoverOpen}
                confirmInputText={confirmInputText}
                setCopyPopoverOpen={setCopyPopoverOpen}
                closeCopyPopoverLater={closeCopyPopoverLater}
                setCopyPopoverResponse={setCopyPopoverResponse}
                copyPopoverResponse={copyPopoverResponse}
                inputRef={inputRef}
              />
            }
            // The label's copy button has a name of its own, which would replace the word in the
            // label's, so the input names the word itself
            aria-label={t('Type {name} to confirm', { name: confirmInputText })}
            placeholder={confirmInputText}
            withAsterisk={true}
            disabled={isDeleting}
            {...form.getInputProps('text')}
          />
          {/* What the copy button did, for screen readers */}
          <VisuallyHidden role="status">
            {!copyPopoverOpen
              ? ''
              : copyPopoverResponse === 'success'
                ? t('Copied to clipboard')
                : t('Failed to copy to clipboard')}
          </VisuallyHidden>

          {errorMsg && (
            <Alert
              color="red"
              icon={<CustomIcon icon="tabler-database-exclamation" size="sm" />}
            >
              {errorMsg}
            </Alert>
          )}

          <Group justify="flex-end">
            <CustomButton
              type="button"
              onClick={handleCancel}
              variant="outline"
              color="gray"
              leftIcon={<CustomIcon icon="tabler:cancel" />}
            >
              {t('Cancel')}
            </CustomButton>
            <CustomButton
              type="submit"
              color="red"
              disabled={!form.isValid() || !form.isDirty() || isDeleting}
              leftIcon={
                isDeleting ? (
                  <Loader size="sm" />
                ) : (
                  <CustomIcon icon="tabler:trash" />
                )
              }
            >
              {confirmButtonText}
            </CustomButton>
          </Group>
        </Stack>
      </form>
    </Stack>
  );
}

/**
 * What a failed delete says: the backend's status message, which the gateway's error Response
 * carries in its `error` field, or else the error's own message, such as a fetch that failed
 * offline.
 */
function failureMessage(err: unknown): string | undefined {
  const failed = err as
    | { error?: { message?: unknown } | null; message?: unknown }
    | null
    | undefined;
  const status = failed?.error?.message;
  if (typeof status === 'string' && status !== '') return status;
  return typeof failed?.message === 'string' ? failed.message : undefined;
}

const CustomLabel = ({
  copyPopoverOpen,
  confirmInputText,
  setCopyPopoverOpen,
  closeCopyPopoverLater,
  setCopyPopoverResponse,
  copyPopoverResponse,
  inputRef,
}: {
  copyPopoverOpen: boolean;
  confirmInputText: string;
  setCopyPopoverOpen: (open: boolean) => void;
  closeCopyPopoverLater: () => void;
  setCopyPopoverResponse: (response: 'success' | 'failure' | null) => void;
  copyPopoverResponse: 'success' | 'failure' | null;
  inputRef: RefObject<HTMLInputElement | null>;
}) => (
  <CustomGroup clamped spacing="xs">
    {tNodes('Type {name} to confirm', {
      name: (
    <Popover opened={!!copyPopoverOpen} position="top">
      <Popover.Target>
        <Box
          component="button"
          type="button"
          sx={(theme) => ({
            // The theme's red text, at AA on the dialog in both schemes
            color: 'var(--mantine-color-red-text)',
            display: 'flex',
            alignItems: 'center',
            borderRadius: theme.radius.sm,
            backgroundColor: 'transparent',
            border: 'none',
            cursor: 'pointer',
            padding: '0!important',
            '& .mantine-Button-root': {
              height: 'auto!important',
            },
          })}
          aria-label={t('Copy {name}', { name: confirmInputText })}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(confirmInputText);
              setCopyPopoverResponse('success');
              setCopyPopoverOpen(true);
              inputRef.current?.focus();
              closeCopyPopoverLater();
            } catch {
              // The browser refused the clipboard: the popover says so, as it says a copy worked
              setCopyPopoverResponse('failure');
              setCopyPopoverOpen(true);
              closeCopyPopoverLater();
            }
          }}
        >
          {confirmInputText}
          <CustomIcon icon="tabler:clipboard-copy" size="xs" />
        </Box>
      </Popover.Target>
      <Popover.Dropdown
        style={{
          borderColor: copyPopoverResponse === 'success' ? 'green' : 'red',
          padding: '2px 8px',
        }}
      >
        {copyPopoverResponse === 'success'
          ? t('Copied to clipboard')
          : t('Failed to copy to clipboard')}
      </Popover.Dropdown>
    </Popover>
      ),
    }).map((part, i) =>
      typeof part === 'string' ? (
        part.trim() !== '' && (
          <Text key={i} c="dimmed">
            {part.trim()}
          </Text>
        )
      ) : (
        part
      ),
    )}
  </CustomGroup>
);

// The dialog of Save a copy and Use: the source to copy a dagboard into, what the copy carries,
// whether it trusts code from outside the app, the files it would replace, and the copy itself;
// or, once a copy into the workspace asks, the version of each git library to run it on
// (VersionChoice.tsx). It reports inline and shows no Iconify icon, as Add a source doesn't.
import {
  Alert,
  Button,
  Group,
  Loader,
  Modal,
  Select,
  Stack,
  Text,
} from '@mantine/core';
import type { Source } from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';

import { useBusyFocus } from '../../hooks/useBusyFocus.ts';
import { useFocusReturnOnMount } from '../../hooks/useFocusReturnOnMount.ts';
import { VersionChoices } from '../VersionChoice.tsx';
import { CopyPlan } from './CopyPlan.tsx';
import { useSaveCopy } from './useSaveCopy.ts';

/**
 * Save a copy of a source's dagboard, into a source the user chooses, or with `to`, Use, which
 * copies it into that source alone, the workspace. `onClose` follows a copy, and Cancel too, unless
 * `onCancel` is given.
 */
export function SaveCopyDialog({
  source,
  org,
  id,
  to: fixed,
  onClose,
  onCancel = onClose,
}: {
  source: Source;
  org: string;
  /** The dagboard's id. */
  id: string;
  /** The one source it's copied into, for Use. */
  to?: string;
  onClose: () => void;
  onCancel?: () => void;
}) {
  const {
    targets,
    to,
    title,
    choose,
    planned,
    conflicts,
    failed,
    busy,
    choices,
    copy,
    update,
    leave,
  } = useSaveCopy({ source, org, id, fixed, onClose });

  // Mounted open and gone once closed, so Mantine can't give the focus back itself
  useFocusReturnOnMount();
  // The copy's button takes back the focus the browser takes from it while it's busy, where it fails
  const copyRef = useBusyFocus(busy);

  return (
    <Modal
      opened
      // Once sent, the copy can't be called back, and it opens the copy when it ends, so the dialog
      // stays until then, where a failure shows: Cancel and every other way out wait for it
      onClose={() => {
        if (!busy) onCancel();
      }}
      closeOnEscape={!busy}
      closeOnClickOutside={!busy}
      closeButtonProps={{ disabled: busy }}
      title={
        fixed === undefined
          ? t('Save a copy of {name}', { name: id })
          : t('Use {name}', { name: id })
      }
      size="lg"
    >
      <Stack data-testid="save-copy-dialog">
        {choices !== undefined ? (
          <>
            <VersionChoices
              name={id}
              source={source.title}
              choices={choices}
              busy={busy}
              onUpdate={() => void update()}
              onLeave={leave}
            />
            {failed && (
              <Alert color="red" title={t('No copy')}>
                {failed}
              </Alert>
            )}
          </>
        ) : (
          <>
            {fixed !== undefined ? (
              <Text size="sm">
                {t('A copy of it goes in {source}, where you can change it.', {
                  source: title ?? '',
                })}
              </Text>
            ) : targets.length === 0 ? (
              <Text size="sm">
                {t(
                  'No other source can be written to. Add a read-write source first.'
                )}
              </Text>
            ) : (
              <Select
                label={t('To')}
                data={targets.map(({ namespace, title }) => ({
                  value: namespace,
                  label: title,
                }))}
                value={to ?? null}
                onChange={(value) => choose(value ?? undefined)}
                allowDeselect={false}
                data-testid="save-copy-target"
              />
            )}
            {to !== undefined && planned === undefined && failed === undefined && (
              <Group gap="sm">
                <Loader size="sm" />
                <Text size="sm">{t('Checking what the copy includes…')}</Text>
              </Group>
            )}
            {planned !== undefined && (
              <CopyPlan planned={planned} source={source.title} />
            )}
            {planned !== undefined && source.untrusted && !conflicts && (
              <Text size="sm" data-testid="save-copy-trust">
                {t(
                  "Its code is from outside the app. Saving a copy in {source} trusts it and runs it with the workspace's code.",
                  { source: title ?? '' }
                )}
              </Text>
            )}
            {conflicts && (
              <Alert
                color="orange"
                title={t('{source} has other files by these names', {
                  source: title ?? '',
                })}
              >
                {t(
                  'Nothing was copied, since the copy would replace them. Choose another source, or rename them in {source}.',
                  { source: title ?? '' }
                )}
              </Alert>
            )}
            {failed && (
              <Alert color="red" title={t('No copy')}>
                {failed}
              </Alert>
            )}
            <Group justify="flex-end">
              <Button variant="default" onClick={onCancel} disabled={busy}>
                {t('Cancel')}
              </Button>
              <Button
                ref={copyRef}
                loading={busy}
                disabled={planned === undefined || conflicts}
                onClick={() => void copy()}
                data-testid="save-copy-confirm"
              >
                {fixed === undefined
                  ? source.untrusted
                    ? t('Trust and save a copy')
                    : t('Save a copy')
                  : source.untrusted
                    ? t('Trust and use')
                    : t('Use')}
              </Button>
            </Group>
          </>
        )}
      </Stack>
    </Modal>
  );
}

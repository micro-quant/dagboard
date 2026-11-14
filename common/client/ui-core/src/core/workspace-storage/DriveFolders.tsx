// The folder in a cloud drive that the workspace is kept in too, chosen in place under
// "Kept in" once the user signed in to the drive: one of the folders in the app's own folder there,
// which are all the app may see of the drive, or a new one by its name. The drive answers the
// listing, so a sign-in that expired shows as the drive's refusal, with a button that signs in
// again, from the click. The subscriber's dagboard.ai account lists the folders in its
// top folder, which only they open. Others reach a drive's folder, so a workspace whose library is
// still unnamed names it there first, but not in the account (LibraryNameField.tsx).
import { useId, useState } from 'react';
import { Group, Radio, Stack, Text, TextInput } from '@mantine/core';
import {
  Code,
  statusOfRejection,
  type WorkspaceDrive,
  type WorkspaceDriveId,
} from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';
import CustomRadioGroup from '@microquant/ui-kit/core/custom/CustomRadioGroup.tsx';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { useBackend } from '../backend/BackendProvider.tsx';
import { rejectionMessage } from '../backend/errors.ts';
import { CardButton } from '../user-settings/SettingsParts.tsx';
import { LibraryNameField, useAskedLibrary } from './LibraryNameField.tsx';
import type { FolderAction } from './workspace-storage.ts';

/** The subscriber's dagboard.ai account, among the drives, as @microquant/contracts/storage's ACCOUNT_DRIVE. */
export const ACCOUNT = 'dagboard' satisfies WorkspaceDriveId;
/** The app's own folder in each drive: Google Drive's in My Drive, and OneDrive's and Dropbox's app folder, under Apps. */
export const APP_FOLDER = 'dagboard.ai';
/**
 * The name a new folder gets unless the user gives another, the same in every drive and as the
 * name suggested for a new repo, which its library is named from (dagboard_workspace).
 */
const NEW_FOLDER = 'dagboard.workspace';

/**
 * A drive's values for a message that names it with `{drive, select, dagboard {your dagboard.ai
 * account} other {{name}}}`, as in Keep in …: the drive's own name, or the subscriber's account,
 * which each language words as it needs.
 */
export const driveOf = ({ id, name }: Pick<WorkspaceDrive, 'id' | 'name'>) => ({
  drive: id === ACCOUNT ? ACCOUNT : 'other',
  name,
});

// The choice of a new folder, beside the drive's ids
const NEW = '';

type Listing =
  | { folders: { id: string; name: string }[] }
  | { failed: string; signIn: boolean };

export function DriveFolderChooser({
  drive,
  action: { run, working },
  onChosen,
  onCancel,
}: {
  drive: WorkspaceDrive;
  /** The folder actions of the card, whose message says why keeping it there failed. */
  action: FolderAction;
  onChosen: () => void;
  onCancel: () => void;
}) {
  const { storage } = useBackend();
  const queryClient = useQueryClient();
  const queryKey = ['drive-folders', drive.id];
  const { data } = useQuery<Listing>({
    queryKey,
    queryFn: async () => {
      try {
        return { folders: await storage!.driveFolders!(drive.id) };
      } catch (error) {
        const status = await statusOfRejection(error);
        return {
          failed: await rejectionMessage(error),
          signIn: status?.code === Code.UNAUTHENTICATED,
        };
      }
    },
    staleTime: 0,
  });
  const [choice, setChoice] = useState<string>();
  const [name, setName] = useState(NEW_FOLDER);
  // The line above the folders, which names their choice
  const headingId = useId();

  const folders = data && 'folders' in data ? data.folders : undefined;
  // The first folder there, or a new one where there's none
  const chosen = choice ?? folders?.[0]?.id ?? NEW;
  // Others reach a drive's folder, but not the account's, so a library still unnamed is named first
  const library = useAskedLibrary(
    chosen === NEW
      ? name.trim()
      : (folders?.find(({ id }) => id === chosen)?.name ?? ''),
    drive.id !== ACCOUNT
  );
  const keep = () =>
    void run((port) => {
      const folder = chosen === NEW ? { name: name.trim() } : { id: chosen };
      return library.library === undefined
        ? port.useDriveFolder!(drive.id, folder)
        : port.useDriveFolder!(drive.id, folder, { library: library.library });
    }).then((ok) => ok && onChosen());
  const signIn = () =>
    void run(async (port) => {
      if (await port.signInDrive!(drive.id)) {
        await queryClient.invalidateQueries({ queryKey });
      }
      return undefined;
    });

  return (
    <Stack gap="xs" data-testid="drive-folders">
      <Text size="sm" fw={500} id={headingId}>
        {t('Choose a folder in {drive, select, dagboard {your dagboard.ai account} other {{name}}}', driveOf(drive))}
      </Text>
      <Text size="xs" c="dimmed">
        {drive.id === ACCOUNT
          ? t(
              'The dagboard.ai account keeps the workspace in a folder only you can open, in each browser you sign in to.'
            )
          : t(
              'The app sees only its own folder in {drive}, {app}, and keeps the workspace in a folder there.',
              { drive: drive.name, app: APP_FOLDER }
            )}
      </Text>
      {!data && (
        <Text size="xs" c="dimmed">
          {t('Looking in {drive, select, dagboard {your dagboard.ai account} other {{name}}}…', driveOf(drive))}
        </Text>
      )}
      {data && 'failed' in data && (
        <Stack gap={4} align="flex-start">
          <Text size="xs" c="red" data-testid="drive-folders-failed">
            {data.failed}
          </Text>
          {data.signIn && (
            <CardButton loading={working} onClick={signIn}>
              {t('Sign in to {drive, select, dagboard {your dagboard.ai account} other {{name}}}', driveOf(drive))}
            </CardButton>
          )}
        </Stack>
      )}
      {folders && (
        <CustomRadioGroup
          value={chosen}
          onChange={setChoice}
          aria-labelledby={headingId}
        >
          <Stack gap="xs">
            {folders.map((folder) => (
              <Radio key={folder.id} value={folder.id} label={folder.name} />
            ))}
            <Radio value={NEW} label={t('New folder')} />
            {chosen === NEW && (
              <TextInput
                size="xs"
                aria-label={t('New folder name')}
                value={name}
                onChange={(event) => setName(event.currentTarget.value)}
              />
            )}
          </Stack>
        </CustomRadioGroup>
      )}
      {folders && <LibraryNameField library={library} disabled={working} />}
      <Group gap="xs">
        <CardButton
          variant="filled"
          loading={working}
          disabled={
            !folders ||
            (chosen === NEW && !isName(name.trim())) ||
            library.error !== undefined
          }
          onClick={keep}
        >
          {t('Use this folder')}
        </CardButton>
        <CardButton disabled={working} onClick={onCancel}>
          {t('Cancel')}
        </CardButton>
      </Group>
    </Stack>
  );
}

// A folder's name, as the drives take one
const isName = (name: string) =>
  name !== '' && name !== '.' && name !== '..' && !/[/\\]/.test(name);

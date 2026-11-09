// Sources in a cloud drive, for a backend whose sources read folders in drives: what a
// read needs before it can go on, the user's sign-in to the drive, which only a click opens, or, in
// a drive with a picker of its own, as Google Drive's, the folder picked there, since the app sees
// only the folders it made and those the user picks; and the folders in the app's own folder in
// the drive, which the user chooses a source from, or picks another in the drive's picker.
import { useEffect, useId, useRef, useState } from 'react';
import { Alert, Button, Group, Loader, Stack, Text } from '@mantine/core';
import {
  Code,
  statusOfRejection,
  type SourceDrive,
  type WorkspaceDriveFolder,
  type WorkspaceDriveId,
} from '@microquant/api-core';
import { LINK_DRIVES, type DriveProvider } from '@microquant/contracts/bundles';
import { t } from '@microquant/model/core/i18n/locale';

import { useBackend } from '../../backend/BackendProvider.tsx';
import { rejectionMessage } from '../../backend/errors.ts';

/** What a read from a drive needs first: the user's sign-in, or the folder picked in the drive's own picker. */
export type DriveNeed = 'signIn' | 'pick';

/** The need a read's rejection says, or undefined for a failure that's no need. */
export async function driveNeed(
  error: unknown,
  drive: SourceDrive
): Promise<DriveNeed | undefined> {
  const code = (await statusOfRejection(error))?.code;
  if (code === Code.UNAUTHENTICATED) return 'signIn';
  return code === Code.NOT_FOUND && drive.picker ? 'pick' : undefined;
}

/** The drive with this id, as the sources offer it, or undefined where they don't. */
export const sourceDrive = (
  drives: readonly SourceDrive[] | undefined,
  id: WorkspaceDriveId
): SourceDrive | undefined => drives?.find((drive) => drive.id === id);

/** The drive a link's provider names, as the sources offer it. */
export const linkDrive = (
  drives: readonly SourceDrive[] | undefined,
  provider: DriveProvider
): SourceDrive | undefined => sourceDrive(drives, LINK_DRIVES[provider]);

/**
 * The button that meets a read's need: signs in to the drive, or picks the folder in its picker,
 * at `item` when the read names one, and then calls `then`, with the folder picked. It says why it
 * couldn't, as when the browser blocked the window.
 */
export function DriveNeedButton({
  drive,
  need,
  item,
  then,
}: {
  drive: SourceDrive;
  need: DriveNeed;
  item?: string;
  then: (picked?: WorkspaceDriveFolder) => void;
}) {
  const { storage, sources } = useBackend();
  const [failed, setFailed] = useState<string>();
  // Called at once, while the click's activation lasts
  const act = () => {
    setFailed(undefined);
    const acting =
      need === 'signIn'
        ? storage!
            .signInDrive!(drive.id)
            .then((signedIn) => signedIn && then())
        : sources!
            .pickDrive!(drive.id, item)
            .then((picked) => picked && then(picked));
    acting.catch(async (error: unknown) =>
      setFailed(await rejectionMessage(error))
    );
  };
  if (need === 'signIn' ? !storage?.signInDrive : !sources?.pickDrive) {
    return null;
  }
  return (
    <Stack gap="xs">
      {failed && (
        <Alert color="red" title={t("Couldn't reach {drive}", { drive: drive.name })}>
          {failed}
        </Alert>
      )}
      <Group justify="flex-end">
        <Button onClick={act} data-testid={`drive-${need}`}>
          {need === 'signIn'
            ? t('Sign in to {drive}', { drive: drive.name })
            : t('Choose it in {drive}…', { drive: drive.name })}
        </Button>
      </Group>
    </Stack>
  );
}

type List =
  | { state: 'listing' }
  | { state: 'signIn' }
  | { state: 'listed'; folders: WorkspaceDriveFolder[] }
  | { state: 'failed'; message: string };

/**
 * The folders in the app's own folder in the drive, once the user signed in, each of which
 * `choose` reads, and, for a drive with a picker, the picker, for a folder elsewhere in the drive,
 * such as one shared with the user. `back`, where given, goes back to the other sources, and
 * `signInText` says what the sign-in is for. `takeFocus` is for a list that replaces the button
 * the user pressed: its first button takes the focus once it's read, as it does once Sign in,
 * which the list replaces too, has signed in, so that the focus doesn't fall to the page.
 */
export function DriveFolderList({
  drive,
  choose,
  back,
  takeFocus = false,
  signInText = t(
    'Sign in to {drive} to open dagboards and Logic Bricks from a folder there. The app reads the folder, and writes nothing to it.',
    { drive: drive.name }
  ),
}: {
  drive: SourceDrive;
  choose: (folder: WorkspaceDriveFolder) => void;
  back?: () => void;
  takeFocus?: boolean;
  signInText?: string;
}) {
  const { storage } = useBackend();
  const [list, setList] = useState<List>({ state: 'listing' });
  const id = useId();
  const listRef = useRef<HTMLDivElement>(null);
  // Whether the list's first button takes the focus once the read ends, where it's still lost
  const focusing = useRef(takeFocus);

  const listFolders = async () => {
    if (!storage?.driveFolders) {
      setList({ state: 'listed', folders: [] });
      return;
    }
    setList({ state: 'listing' });
    try {
      setList({
        state: 'listed',
        folders: await storage.driveFolders(drive.id),
      });
    } catch (error) {
      setList(
        (await driveNeed(error, { ...drive, picker: false })) === 'signIn'
          ? { state: 'signIn' }
          : { state: 'failed', message: await rejectionMessage(error) }
      );
    }
  };

  useEffect(() => {
    void listFolders();
  }, [drive.id]);

  useEffect(() => {
    if (!focusing.current || list.state === 'listing') return;
    focusing.current = false;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    listRef.current
      ?.querySelector<HTMLButtonElement>('button:not(:disabled)')
      ?.focus();
  }, [list.state]);

  return (
    <Stack ref={listRef} data-testid={`drive-folders-${drive.id}`}>
      {list.state === 'listing' && (
        <Group gap="sm">
          <Loader size="sm" />
          <Text size="sm">
            {t('Listing your folders in {drive}…', { drive: drive.name })}
          </Text>
        </Group>
      )}
      {list.state === 'signIn' && (
        <>
          <Text size="sm">{signInText}</Text>
          <DriveNeedButton
            drive={drive}
            need="signIn"
            then={() => {
              // The folders take Sign in's place, and its focus
              focusing.current = true;
              void listFolders();
            }}
          />
        </>
      )}
      {list.state === 'failed' && (
        <Alert
          color="red"
          title={t("Couldn't list your folders in {drive}", {
            drive: drive.name,
          })}
        >
          {list.message}
        </Alert>
      )}
      {list.state === 'listed' && (
        <>
          <Text size="sm">
            {list.folders.length > 0
              ? t("The folders in the app's folder in {drive}:", {
                  drive: drive.name,
                })
              : t("The app's folder in {drive} has no folders yet.", {
                  drive: drive.name,
                })}
          </Text>
          {list.folders.map((folder, i) => (
            <Group key={folder.id} justify="space-between" wrap="nowrap">
              <Text size="sm" truncate id={`${id}-folder-${i}`}>
                {folder.name}
              </Text>
              {/* Described by its folder's name, so each Open says which folder it opens */}
              <Button
                size="xs"
                variant="default"
                onClick={() => choose(folder)}
                aria-describedby={`${id}-folder-${i}`}
                data-testid="drive-folder"
              >
                {t('Open')}
              </Button>
            </Group>
          ))}
          {drive.picker && (
            <>
              <Text size="sm">
                {t(
                  'Or choose a folder elsewhere in {drive}, such as one shared with you, which the app can then read.',
                  { drive: drive.name }
                )}
              </Text>
              <DriveNeedButton
                drive={drive}
                need="pick"
                then={(picked) => picked && choose(picked)}
              />
            </>
          )}
        </>
      )}
      {back && (
        <Group justify="flex-start">
          <Button size="xs" variant="subtle" onClick={back}>
            {t('Back')}
          </Button>
        </Group>
      )}
    </Stack>
  );
}

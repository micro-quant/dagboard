// What a place picked from Workspace storage's dropdown asks for, in place, before the workspace
// is kept there.
import { useState, type ReactNode } from 'react';
import { Group, Stack, Text } from '@mantine/core';
import type { WorkspaceFolder } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import { useBackend } from '../backend/BackendProvider.tsx';
import { CardButton } from '../user-settings/SettingsParts.tsx';
import { DriveFolderChooser, driveOf } from './DriveFolders.tsx';
import { HistorySwitch } from './FolderHistory.tsx';
import { RepoChooser, ServerRepoChooser } from './RepoChooser.tsx';
import {
  BROWSER,
  driveOption,
  FOLDER,
  repoOption,
  SERVER_KINDS,
  serverOption,
} from './storage-options.ts';
import { folderLine } from './storage-text.ts';
import { useFolderAction } from './workspace-storage.ts';

/**
 * What a place the user picked asks for, before the workspace is kept there: this browser alone,
 * from a button, a folder from the picker, a sign-in to the drive, from the click, then its
 * folder, or a repo and the host's token.
 */
export function StorageSetup({
  option,
  from,
  onDone,
}: {
  option: string;
  /** Where the workspace is kept now, besides this browser. */
  from: WorkspaceFolder | undefined;
  onDone: () => void;
}) {
  const { storage } = useBackend();
  const action = useFolderAction();
  const { run, working, failed } = action;
  const drive = storage?.drives?.find(({ id }) => driveOption(id) === option);
  const host = storage?.repoHosts?.find((h) => repoOption(h) === option);
  const server = SERVER_KINDS.find((kind) => serverOption(kind) === option);
  // Whether the user signed in to the drive: a sign-in this browser keeps counts
  const [signedIn, setSignedIn] = useState(
    drive !== undefined && storage?.driveSignedIn?.(drive.id) === true
  );
  // Whether a folder on the device is a git repo too, whose history the app keeps
  const [history, setHistory] = useState(true);
  const cancel = (
    <CardButton key="cancel" disabled={working} onClick={onDone}>
      {t('Cancel')}
    </CardButton>
  );
  const done = (ok: boolean) => ok && onDone();

  let setup: ReactNode;
  if (option === BROWSER) {
    setup = (
      <>
        <Text size="xs" c="dimmed">
          {from
            ? t('Stops syncing {place}. Its files stay there.', {
                place: folderLine(from),
              })
            : t('Stops syncing. Its files stay there.')}
        </Text>
        <Group gap={8}>
          <CardButton
            loading={working}
            onClick={() => void run((port) => port.useBrowser!()).then(done)}
          >
            {t('Keep in this browser only')}
          </CardButton>
          {cancel}
        </Group>
      </>
    );
  } else if (option === FOLDER) {
    setup = (
      <>
        <Text size="xs" c="dimmed">
          {t(
            'An empty folder gets the workspace. A folder that has one is merged with it.'
          )}
        </Text>
        <HistorySwitch
          checked={history}
          disabled={working}
          onChange={setHistory}
        />
        <Group gap={8}>
          <CardButton
            loading={working}
            onClick={() =>
              void run((port) => port.chooseFolder!({ history })).then(done)
            }
          >
            {t('Choose folder')}
          </CardButton>
          {cancel}
        </Group>
      </>
    );
  } else if (drive && signedIn) {
    setup = (
      <DriveFolderChooser
        drive={drive}
        action={action}
        onChosen={onDone}
        onCancel={onDone}
      />
    );
  } else if (drive) {
    setup = (
      <Group gap={8}>
        <CardButton
          loading={working}
          onClick={() =>
            void run(async (port) => {
              if (await port.signInDrive!(drive.id)) setSignedIn(true);
              return undefined;
            })
          }
        >
          {t('Sign in to {drive, select, dagboard {your dagboard.ai account} other {{name}}}', driveOf(drive))}
        </CardButton>
        {cancel}
      </Group>
    );
  } else if (host) {
    setup = (
      <RepoChooser
        host={host}
        action={action}
        onChosen={onDone}
        onCancel={onDone}
      />
    );
  } else if (server) {
    setup = (
      <ServerRepoChooser
        kind={server}
        action={action}
        onChosen={onDone}
        onCancel={onDone}
      />
    );
  }

  return (
    <Stack gap={6} align="flex-start" data-testid="storage-setup">
      {setup}
      {failed && (
        <Text size="xs" c="red" role="alert" data-testid="storage-folder-failed">
          {failed}
        </Text>
      )}
    </Stack>
  );
}

// Add a source's folder in a cloud drive: once the user signed in to the drive picked,
// the folders in the app's folder there, or another one picked in the drive's own picker, such as
// one shared with them (DriveFolderList), and the folder chosen. Whether the account may
// change the folder, and whether it's someone else's, the backend says as the dialog adds it.
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Button, Group, Stack, Text } from '@mantine/core';
import type { SourceDrive, WorkspaceDriveFolder } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import { DriveFolderList } from '../bundles/sources/drives.tsx';
import type { SourcePlaceProps } from './source-places.ts';

export function CloudSourceTab({
  drive,
  onRequest,
}: SourcePlaceProps & { drive: SourceDrive }) {
  const [folder, setFolder] = useState<WorkspaceDriveFolder>();
  // Whether the list came back on Choose another…, whose focus it takes
  const [again, setAgain] = useState(false);
  const another = useRef<HTMLButtonElement>(null);

  if (folder === undefined) {
    return (
      <DriveFolderList
        drive={drive}
        takeFocus={again}
        signInText={t('Sign in to {drive} to add a folder from it.', { drive: drive.name })}
        choose={(chosen) => {
          // The folder chosen takes the list's place, so its Choose another… takes the focus
          // that the folder's Open, or the drive's picker, had
          flushSync(() => setFolder(chosen));
          const active = document.activeElement;
          if (active === null || active === document.body) {
            another.current?.focus();
          }
          onRequest({
            kind: 'cloud',
            drive: { drive: drive.id, id: chosen.id, name: chosen.name },
          });
        }}
      />
    );
  }
  return (
    <Stack gap="xs">
      <Group justify="space-between" wrap="nowrap">
        <Text size="sm" truncate data-testid="source-drive-folder">
          {t('{folder} in {drive}', { folder: folder.name, drive: drive.name })}
        </Text>
        <Button
          ref={another}
          variant="default"
          style={{ flexShrink: 0 }}
          onClick={() => {
            setAgain(true);
            setFolder(undefined);
            onRequest(undefined);
          }}
          data-testid="source-choose-drive-folder"
        >
          {t('Choose another…')}
        </Button>
      </Group>
    </Stack>
  );
}

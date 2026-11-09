import { useRef } from 'react';
import { Button, Code, Group, Stack, Text } from '@mantine/core';
import type { WorkspaceFolder } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import { KeptIn } from '../../workspace-storage/StorageRows.tsx';
import { gitCommands } from '../share-repo.ts';
import { CopyText } from '../../common/CopyText.tsx';

/**
 * Publishing with the user's own git: where the browser can keep a folder, "Kept in" to choose
 * one, and elsewhere what needs such a browser, since a repo isn't shared as a zip; then the git
 * commands to run in the folder, to copy.
 */
export function OwnGitStep({
  remote,
  folder,
  keepsFolder,
  keepsInDrive,
}: {
  remote: string;
  folder?: WorkspaceFolder;
  keepsFolder: boolean;
  keepsInDrive: boolean;
}) {
  const commands = useRef<HTMLPreElement>(null);
  return (
    <Stack gap="xs">
      {keepsFolder ? (
        <>
          <Text size="xs" c="dimmed">
            {t(
              'Keep the workspace in a folder on this device, synced as you work. Choose an empty folder or a clone of the repo.'
            )}
          </Text>
          <KeptIn />
        </>
      ) : (
        <Text size="sm" data-testid="share-repo-no-folder">
          {t(
            'Writing to a folder on this device needs Chrome or Edge on a computer. In this browser, push from the app{drive, select, yes { or keep them in a cloud drive.} other {.}}',
            { drive: keepsInDrive ? 'yes' : 'no' }
          )}
        </Text>
      )}
      <Text size="sm">
        {folder
          ? t('In a terminal, in the folder {folder}:', {
              folder: folder.name,
            })
          : t('In a terminal, in the folder the workspace is kept in:')}
      </Text>
      <Code block ref={commands} data-testid="git-commands">
        {gitCommands(remote)}
      </Code>
      <CopyText value={gitCommands(remote)} select={commands}>
        {({ copied, copy, feedback }) => (
          <>
            <Group gap="sm" wrap="nowrap" align="flex-start">
              <Button
                size="xs"
                variant="default"
                fw={400}
                style={{ flexShrink: 0 }}
                onClick={copy}
              >
                {copied ? t('Copied') : t('Copy the commands')}
              </Button>
              <Text size="xs" c="dimmed">
                {t(
                  'In a clone of the repo, skip git init and git remote add. The folder syncs as you work. Commit and push again to share changes.'
                )}
              </Text>
            </Group>
            {feedback}
          </>
        )}
      </CopyText>
    </Stack>
  );
}

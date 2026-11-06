// The update's step when the source couldn't be read, or a folder's before the user picks it.
import { Alert, Button, Group, Stack, Text } from '@mantine/core';
import type { BundleOrigin, Sources } from '@microquant/api-core';
import { originName } from '@microquant/contracts/bundles';
import { t } from '@microquant/model/core/i18n/locale';

import { DriveNeedButton, sourceDrive, type DriveNeed } from '../drives.tsx';
import { originText } from '../sources.ts';
import { readAgain, type Reading } from './update-step.ts';
import { ZipSource } from './ZipSource.tsx';

/**
 * Why the source couldn't be read, and how to read it again: a repo at once, a drive's folder once
 * the user signs in, or picks it again in the drive's picker, and a folder once the user picks it.
 */
export function PickAgain({
  sources,
  origin,
  failed,
  need,
  read,
}: {
  sources: Sources;
  origin: BundleOrigin;
  failed?: string;
  need?: DriveNeed;
  read: (reading: Reading) => void;
}) {
  const drive =
    origin.kind === 'drive'
      ? sourceDrive(sources.drives, origin.drive)
      : undefined;
  return (
    <Stack>
      {failed && (
        <Alert
          color="red"
          title={t("Couldn't update from {name}", { name: originName(origin) })}
        >
          {failed}
        </Alert>
      )}
      {origin.kind === 'drive' && need && drive && (
        <>
          <Text size="sm">
            {need === 'signIn'
              ? t(
                  'Sign in to {drive} to read {name} again, as it is now, and see what changed since you trusted it.',
                  { drive: drive.name, name: originText(origin) }
                )
              : t(
                  '{drive} lets the app read {name} again once you choose it there.',
                  { drive: drive.name, name: originText(origin) }
                )}
          </Text>
          <DriveNeedButton
            drive={drive}
            need={need}
            item={origin.id}
            then={(picked) =>
              read(() => readAgain(sources, origin, picked?.id))
            }
          />
        </>
      )}
      {origin.kind === 'folder' && (
        <Text size="sm">
          {t(
            'Choose {name} again, as it is now, to see what changed since you trusted it.',
            { name: originText(origin) }
          )}
        </Text>
      )}
      {origin.kind === 'file' && <ZipSource origin={origin} />}
      <Group justify="flex-end">
        {(origin.kind === 'git' || (origin.kind === 'drive' && !need)) && (
          <Button
            variant="default"
            onClick={() => read(() => readAgain(sources, origin))}
          >
            {t('Try again')}
          </Button>
        )}
        {origin.kind === 'folder' && sources.pickFolder && (
          <Button
            variant="default"
            onClick={() => read(() => sources.pickFolder!())}
          >
            {t('Choose the folder…')}
          </Button>
        )}
      </Group>
    </Stack>
  );
}

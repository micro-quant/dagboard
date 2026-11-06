// The ways Share via git offers to publish the workspace, and the one it shows first: push from
// the app, where the window keeps a token for the git hosts; the user's own git, from a folder on
// the device, always offered, since it also says what a browser without folders needs; and a
// cloud drive, where the app offers one the user can share from.
import type { WorkspaceFolder, WorkspaceStorage } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import { ACCOUNT } from '../../workspace-storage/DriveFolders.tsx';
import type { ShareWay } from '../ShareParts.tsx';

export type Way = 'push' | 'git' | 'drive';

/**
 * Whether the app offers a cloud drive to keep the workspace in, apart from the subscriber's
 * account, whose folders only they open.
 */
export function offersDrive(
  storage: Pick<WorkspaceStorage, 'signInDrive' | 'drives'> | undefined
): boolean {
  return (
    storage?.signInDrive !== undefined &&
    (storage.drives ?? []).some(({ id }) => id !== ACCOUNT)
  );
}

/** The ways to publish, in the order their cards show: push from the app, your own git, a cloud drive. */
export function shareWays({
  pushes,
  keepsInDrive,
}: {
  /** Whether the app pushes, with a token the window keeps for the repo's host. */
  pushes: boolean;
  keepsInDrive: boolean;
}): ShareWay<Way>[] {
  return [
    ...(pushes
      ? [
          {
            value: 'push' as const,
            icon: 'tabler:cloud-upload',
            title: t('Push from the app'),
            hint: t('With your GitHub or GitLab token'),
          },
        ]
      : []),
    {
      value: 'git',
      icon: 'tabler:terminal-2',
      title: t('With your own git'),
      hint: t('From a folder on this device'),
    },
    ...(keepsInDrive
      ? [
          {
            value: 'drive' as const,
            icon: 'tabler:cloud',
            title: t('In a cloud drive'),
            hint: t("Shared with the drive's own sharing"),
          },
        ]
      : []),
  ];
}

/**
 * The way the workspace is kept for, which is chosen until the user picks one: a cloud drive's
 * folder, where drives are offered; else a folder on the device, or no push from the app, your
 * own git; else a push from the app.
 */
export function keptWay({
  folder,
  pushes,
  keepsInDrive,
}: {
  folder: Pick<WorkspaceFolder, 'drive'> | undefined;
  pushes: boolean;
  keepsInDrive: boolean;
}): Way {
  return folder?.drive && folder.drive.id !== ACCOUNT && keepsInDrive
    ? 'drive'
    : folder || !pushes
      ? 'git'
      : 'push';
}

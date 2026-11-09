// Workspace storage's dropdown: the places the port can keep the workspace in, each as a value,
// and the value and the name of the place the workspace is kept in now.
import type { ComboboxItem, ComboboxItemGroup } from '@mantine/core';
import type {
  GitHost,
  WorkspaceDrive,
  WorkspaceDriveId,
  WorkspaceStorageStatus,
} from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import { useBackend } from '../backend/BackendProvider.tsx';
import { ACCOUNT } from './DriveFolders.tsx';
import {
  hostName,
  isServer,
  serverKind,
  serverLabel,
  type ServerKind,
} from './RepoChooser.tsx';

/** One of the dropdown's entries: a place, or Git server's group of places. */
type StorageOption = ComboboxItem | ComboboxItemGroup<ComboboxItem>;

/** The dropdown's value for keeping the workspace in this browser only. */
export const BROWSER = 'browser';
/** Its value for a folder on the device. */
export const FOLDER = 'folder';
export const driveOption = (id: WorkspaceDriveId) => `drive:${id}`;
export const repoOption = (host: GitHost) => `repo:${host}`;
export const serverOption = (kind: ServerKind) => `server:${kind}`;
export const SERVER_KINDS: readonly ServerKind[] = ['url', 'local'];

/** The dropdown's value for where the status says the workspace is kept. */
export function keptIn({ location, folder }: WorkspaceStorageStatus): string {
  if (location === 'browser' || folder === undefined) return BROWSER;
  if (folder.repo) {
    return isServer(folder.repo.host)
      ? serverOption(serverKind(folder.repo.host))
      : repoOption(folder.repo.host);
  }
  if (folder.drive) return driveOption(folder.drive.id);
  return FOLDER;
}

/** A drive's name as the dropdown lists it: "dagboard.ai account", without the "your" a sentence has. */
const driveLabel = ({ id, name }: WorkspaceDrive) =>
  id === ACCOUNT ? t('dagboard.ai account') : name;

/** Where the workspace is kept, as the dropdown names it, for Storage's line in the dialog's list. */
export function storageLabel(status: WorkspaceStorageStatus): string {
  const { folder } = status;
  if (status.location === 'browser' || folder === undefined) {
    return t('This browser');
  }
  if (folder.repo) {
    return isServer(folder.repo.host)
      ? serverLabel(serverKind(folder.repo.host))
      : hostName(folder.repo.host);
  }
  if (folder.drive) return driveLabel(folder.drive);
  return t('Folder on this device');
}

/**
 * The places the port can keep the workspace in, in the dropdown's order: this browser, Git
 * server's group of the git hosts and the git servers by their URLs, the cloud drives, a folder on
 * the device, then the subscriber's account. Where the workspace is kept now is always among them,
 * even where this browser can't choose it again, as a folder on the device in a browser without
 * the picker.
 */
export function useStorageOptions(
  status: WorkspaceStorageStatus | undefined
): StorageOption[] {
  const { storage } = useBackend();
  const drives = storage?.signInDrive ? (storage.drives ?? []) : [];
  const hosts = storage?.useRepo ? (storage.repoHosts ?? []) : [];
  const servers = storage?.useRepo && storage.gitServers ? SERVER_KINDS : [];
  const git = [
    ...hosts.map((host) => ({
      value: repoOption(host),
      label: hostName(host),
    })),
    ...servers.map((kind) => ({
      value: serverOption(kind),
      label: serverLabel(kind),
    })),
  ];
  const options: StorageOption[] = [
    { value: BROWSER, label: t('This browser') },
    ...(git.length > 0 ? [{ group: t('Git server'), items: git }] : []),
    ...drives
      .filter(({ id }) => id !== ACCOUNT)
      .map((drive) => ({
        value: driveOption(drive.id),
        label: driveLabel(drive),
      })),
    ...(storage?.chooseFolder
      ? [{ value: FOLDER, label: t('Folder on this device') }]
      : []),
    ...drives
      .filter(({ id }) => id === ACCOUNT)
      .map((drive) => ({
        value: driveOption(drive.id),
        label: driveLabel(drive),
      })),
  ];
  const current = status && keptIn(status);
  const listed = options.flatMap((option) =>
    'group' in option ? option.items : [option]
  );
  if (current && !listed.some(({ value }) => value === current)) {
    options.push({ value: current, label: storageLabel(status!) });
  }
  return options;
}

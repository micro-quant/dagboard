// The state of Share via git's ways to publish: the repo's URL the user's settings keep, the
// folder the workspace is kept in, which ways the app offers, and the one chosen, which is the
// way the workspace is kept for until the user picks another.
import { useState } from 'react';
import type { WorkspaceFolder } from '@microquant/api-core';

import { useBackend } from '../../backend/BackendProvider.tsx';
import { useUserSettings } from '../../user-settings/hooks/useUserSettings.ts';
import { useStorageStatus } from '../../workspace-storage/workspace-storage.ts';
import type { ShareWay } from '../ShareParts.tsx';
import { keptWay, offersDrive, shareWays, type Way } from './share-ways.ts';

export interface ShareWayState {
  /** The repo's URL, as last saved, or empty. */
  remote: string;
  /** The folder the workspace is kept in, if any. */
  folder?: WorkspaceFolder;
  /** Whether the browser can keep the workspace in a folder on the device. */
  keepsFolder: boolean;
  /** Whether the app offers a cloud drive to keep the workspace in. */
  keepsInDrive: boolean;
  ways: ShareWay<Way>[];
  /** The way whose details show. */
  way: Way;
  choose: (way: Way) => void;
}

export function useShareWay(): ShareWayState {
  const { storage, hostTokens } = useBackend();
  // Only where the browser can keep a folder
  const keepsFolder = storage?.chooseFolder !== undefined;
  const keepsInDrive = offersDrive(storage);
  const { data: status } = useStorageStatus();
  const folder = status?.location === 'folder' ? status.folder : undefined;
  const { data: remote = '' } = useUserSettings((s) => s.gitRemote ?? '');
  const [chosen, setChosen] = useState<Way>();

  const pushes = Boolean(hostTokens);
  const ways = shareWays({ pushes, keepsInDrive });
  const way = chosen ?? keptWay({ folder, pushes, keepsInDrive });

  return {
    remote,
    folder,
    keepsFolder,
    keepsInDrive,
    ways,
    way,
    choose: setChosen,
  };
}

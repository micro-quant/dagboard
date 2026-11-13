// The steps of a source's update, each with what it shows, and how the source is read again.
import type {
  BundleOrigin,
  BundlePreview,
  SourceRead,
  Sources,
  SourceUpdate,
} from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import type { DriveNeed } from '../drives.tsx';
import { DRIVE_NAMES } from '../sources.ts';

/** What the update would change, which the user reviews in the trust dialog. */
export interface ReviewStep {
  step: 'review';
  read: SourceRead;
  update: SourceUpdate;
  preview: BundlePreview;
  /** The backend's message when writing the update failed. */
  failed?: string;
}

export type Step =
  | { step: 'reading' }
  | { step: 'pick'; failed?: string; need?: DriveNeed }
  | ReviewStep
  | { step: 'current'; read: SourceRead };

/** A read of the source, or undefined once the user closed a folder's picker. */
export type Reading = () => Promise<SourceRead | undefined>;

/**
 * The repo again, at the ref the user trusted, with the commits since, or the drive's folder again,
 * by its id, or the one the user picked in the drive's picker in its place.
 */
export function readAgain(
  sources: Sources,
  origin: BundleOrigin,
  picked?: string
): Promise<SourceRead | undefined> {
  switch (origin.kind) {
    case 'git':
      return sources.readRepo(origin.repo, origin.ref, origin.commit);
    case 'drive':
      return sources.readDrive
        ? sources.readDrive(origin.drive, picked ?? origin.id)
        : Promise.reject(
            new Error(
              t("This app doesn't read sources from {drive}", {
                drive: DRIVE_NAMES[origin.drive],
              })
            )
          );
    // A folder is read again once the user picks it again, and a .zip's file is never read again
    default:
      return Promise.resolve(undefined);
  }
}

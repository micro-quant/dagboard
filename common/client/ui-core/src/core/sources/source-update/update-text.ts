import type { SourceUpdateReview } from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';

import { privateText, versionText } from '../workspace-sources.ts';

/**
 * What the update is, from the version the app reads to the source's newest, and that it keeps the
 * user's version of the files the user changed too.
 */
export function updateNote(
  title: string,
  { from, to, files }: SourceUpdateReview,
  hidden: boolean
): string {
  const was = versionText(from);
  const now = versionText(to);
  const changed =
    was && now
      ? t('What changed in {name} from {was}, the version in use, to {now}.', {
          name: title,
          was,
          now,
        })
      : t('What changed in {name} since the version in use.', { name: title });
  const kept = files.some((file) => file.kept)
    ? `${changed} ${t('Your workspace keeps your version of each file you changed too.')}`
    : changed;
  // A private repo's code goes with a dagboard shared onward that pins its bricks
  return hidden ? `${kept} ${privateText()}` : kept;
}

/** What the check says when the source has nothing new. */
export function currentText(title: string, version: string): string {
  const at = versionText(version);
  return at
    ? t('Nothing new: {name} is at its newest, {version}.', {
        name: title,
        version: at,
      })
    : t('Nothing new: {name} is up to date.', { name: title });
}

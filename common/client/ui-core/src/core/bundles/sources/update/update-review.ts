// What the trust dialog shows of a source's update: each file the update changes, the note on
// what it is, the outside widget packages it takes, and the files and dagboards the scan reads.
import {
  isWidgetCode,
  type BundleOrigin,
  type BundlePreview,
  type BundleWidget,
  type UpdatedFile,
} from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import type { CheckedFile } from '../../untrusted/CodeFindings.tsx';
import type { TrustFile } from '../../untrusted/TrustDialog.tsx';
import { originText, shortCommit } from '../sources.ts';

// A file's change, as its badge says it
const badge = (change: UpdatedFile['change']): string =>
  ({ added: t('new'), changed: t('changed'), removed: t('removed') })[change];

/** A brick, a dagboard or a widget's file the update changes, as the trust dialog shows it: its diff, and whether the workspace keeps its own. */
export function trustFile(file: UpdatedFile): TrustFile {
  const shown = {
    path: file.path,
    kind:
      file.kind === 'brick' || file.kind === 'widget'
        ? file.kind
        : ('dagboard' as const),
    id: file.id,
  };
  if (file.change === 'removed' && file.kind === 'dagboard') {
    return {
      ...shown,
      badge: badge('removed'),
      missing: t(
        'The source no longer has this dagboard, so your workspace keeps it.'
      ),
    };
  }
  return {
    ...shown,
    text: file.diff ?? file.text,
    badge: file.kept ? t('kept yours') : badge(file.change),
    ...(file.kept && {
      note: t(
        "You changed it too since you trusted the source, so your workspace keeps your version. This is how the source's differs from yours."
      ),
    }),
  };
}

/** What the update is, from what the user trusted to what the source has now, and what it keeps. */
export function updateNote(
  trusted: BundleOrigin,
  now: BundleOrigin,
  files: UpdatedFile[]
): string {
  const since =
    trusted.kind === 'git'
      ? t('What changed in {name} since commit {commit}, which you trusted.', {
          name: originText(now),
          commit: shortCommit(trusted.commit),
        })
      : t('What changed in {name} since you trusted it.', {
          name: originText(now),
        });
  return files.some(({ kept }) => kept)
    ? `${since} ${t('Your workspace keeps your version of each file you changed too.')}`
    : since;
}

/**
 * The outside widget packages the update takes, as the source's preview lists them, with why one
 * won't be installed, as the update says.
 */
export function takenWidgets(
  files: UpdatedFile[],
  widgets: BundleWidget[] = []
): BundleWidget[] {
  // One of each widget, whose files share its name
  const first = files.filter(
    ({ id }, i) => files.findIndex((file) => file.id === id) === i
  );
  return first.flatMap(({ id, kept, refused }) => {
    const widget = widgets.find(({ name }) => name === id);
    if (kept || widget === undefined) {
      return [];
    }
    const { refused: _, ...shown } = widget;
    return [{ ...shown, ...(refused !== undefined && { refused }) }];
  });
}

/** The bricks and widgets' files the update takes: those the workspace doesn't keep its own of, nor refuses. */
export const takenFiles = (files: UpdatedFile[]): UpdatedFile[] =>
  files.filter(
    ({ kind, kept, refused }) =>
      (kind === 'brick' || kind === 'widget') && !kept && refused === undefined
  );

/** Of the files taken, the bricks and widgets' code, with its text, which the scan reads. */
export const takenCode = (taken: UpdatedFile[]): CheckedFile[] =>
  taken.flatMap(({ kind, path, text }) =>
    text !== undefined && (kind === 'brick' || isWidgetCode(path))
      ? [{ path, text }]
      : []
  );

/** The dagboards updated, as the source's preview describes them, for the scan. */
export const updatedDagboards = (
  preview: Pick<BundlePreview, 'dagboards'>,
  dagboards: string[]
): { id: string; description?: string }[] =>
  preview.dagboards
    .filter(({ id }) => dagboards.includes(id))
    .map(({ id, searchMetadata }) => ({
      id,
      description: searchMetadata?.singleValue.description,
    }));

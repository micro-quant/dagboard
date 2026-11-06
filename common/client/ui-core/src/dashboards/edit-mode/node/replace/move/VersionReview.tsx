import { t } from '@microquant/model/core/i18n/locale';
import { getDefaultZIndex } from '@mantine/core';
import { isWidgetCode } from '@microquant/api-core';
import type { GitVersionReview } from '@microquant/contracts/sources';
import type { Wiring } from '@microquant/model/dashboards/utils/slot-mapping';

import {
  CodeFindings,
  dagboardsDescription,
} from '../../../../../core/bundles/untrusted/CodeFindings.tsx';
import { TrustDialog } from '../../../../../core/bundles/untrusted/TrustDialog.tsx';
import {
  Commits,
  fileKind,
  OtherFiles,
  trustFile,
} from '../../../../../core/sources/SourceUpdateDialog.tsx';
import { ApiCheck } from './ApiCheck.tsx';
import { LocalChanges } from './LocalChanges.tsx';
import {
  listText,
  reviewedApi,
  type MoveFrom,
  type VersionMove,
} from './move-plan.ts';

interface VersionReviewProps {
  move: VersionMove;
  /** The dagboard as it was when Replace brick… opened. */
  wiring: Wiring;
  /** The versions the move's nodes move from, in the reviews' order. */
  froms: MoveFrom[];
  /** What the version changes from each of them. */
  reviews: GitVersionReview[];
  /** The review shown. */
  at: number;
  trusting: boolean;
  failed: string | undefined;
  /** From the last review: trust the version. */
  onTrust: () => void;
  /** From another: the review from the next version. */
  onNext: () => void;
  onCancel: () => void;
}

/**
 * The review of what the version changes from one of the versions the move's nodes are at: its
 * files with their commits, the user's own change it leaves out, the API check of each brick, by
 * the metadata the repo keeps, and what a scan finds in its code. The last review trusts the
 * version, and the others go on to the next.
 */
export function VersionReview({
  move,
  wiring,
  froms,
  reviews,
  at,
  trusting,
  failed,
  onTrust,
  onNext,
  onCancel,
}: VersionReviewProps) {
  const review = reviews[at]!;
  const last = at === reviews.length - 1;
  // Of several versions, which this review is from
  const of =
    reviews.length > 1
      ? ` (${t('{at} of {count}, {bricks, plural, one {{names} is} other {{names} are}} at {version}', {
          at: at + 1,
          count: reviews.length,
          bricks: froms[at]!.bricks.length,
          names: listText(froms[at]!.bricks),
          version: froms[at]!.name,
        })})`
      : '';
  const files = review.files.flatMap((file) => {
    const shown = trustFile(file);
    return shown ? [shown] : [];
  });
  const checked = review.files.filter(
    ({ path, text }) =>
      text !== undefined &&
      (fileKind(path)?.kind === 'brick' || isWidgetCode(path))
  );
  const library = files
    .find(({ kind }) => kind === 'brick')
    ?.path.split('/')[0];
  // The API check by the metadata the repo keeps, for the bricks it keeps it for
  const { planned, unkept } = reviewedApi(move, wiring, review);
  return (
    <TrustDialog
      // Each version's review afresh
      key={at}
      opened
      name={t('{repo} at {version}', { repo: move.repo, version: move.name })}
      files={files}
      noBricks={t('No changes to Logic Bricks')}
      note={
        review.local
          ? t('What changed in {repo} from {base}, which your change starts on, to {version}.', {
              repo: move.repo,
              base: move.base ?? review.local.base.slice(0, 7),
              version: move.name,
            })
          : reviews.length > 1
            ? t('What changed in {repo} from {from} to {version}{of}.', { repo: move.repo, from: froms[at]!.name, version: move.name, of })
            : t('{nodes, plural, one {What changed in {repo} from the version the node uses to {version}.} other {What changed in {repo} from the version the nodes use to {version}.}}', {
                nodes: move.nodes.length,
                repo: move.repo,
                version: move.name,
              })
      }
      findings={
        <>
          {review.local && (
            <LocalChanges files={review.local.files} move={move} />
          )}
          <Commits commits={review.commits} />
          <ApiCheck planned={planned} move={move} unkept={unkept} />
          <OtherFiles review={review} />
          <CodeFindings
            name={move.repo}
            description={dagboardsDescription(
              files
                .filter(({ kind }) => kind === 'dagboard')
                .map(({ id }) => ({ id }))
            )}
            files={checked.map(({ path, text }) => ({ path, text: text! }))}
            {...(library !== undefined && { modules: [library] })}
            update={{
              diff: checked.map(({ diff }) => diff ?? '').join(''),
              commits: review.commits,
            }}
          />
        </>
      }
      trusting={trusting}
      failed={failed}
      trustLabel={
        last
          ? t('Trust and move to {version}', { version: move.name })
          : t('Next: what changed from {version}', { version: froms[at + 1]!.name })
      }
      // Above Replace brick…, which it opens from
      zIndex={getDefaultZIndex('modal') + 1}
      onTrust={() => (last ? onTrust() : onNext())}
      onCancel={onCancel}
    />
  );
}

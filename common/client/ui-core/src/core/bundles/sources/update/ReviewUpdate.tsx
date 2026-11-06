// What the update would change, in the trust dialog: each file as its diff from the workspace's
// version, a widget's files too, with what the scan finds in the bricks and widgets it changes,
// the outside widget packages it installs, and the data files and widgets it writes or keeps.
import type { BundleOrigin } from '@microquant/api-core';
import { originName } from '@microquant/contracts/bundles';
import { t } from '@microquant/model/core/i18n/locale';

import {
  CodeFindings,
  dagboardsDescription,
} from '../../untrusted/CodeFindings.tsx';
import { TrustDialog } from '../../untrusted/TrustDialog.tsx';
import { DataFiles } from './DataFiles.tsx';
import { KeptWidgets } from './KeptWidgets.tsx';
import {
  takenCode,
  takenFiles,
  takenWidgets,
  trustFile,
  updatedDagboards,
  updateNote,
} from './update-review.ts';
import type { ReviewStep } from './update-step.ts';

export function ReviewUpdate({
  step,
  origin,
  dagboards,
  trusting,
  onTrust,
  onCancel,
}: {
  step: ReviewStep;
  /** The source as the user trusted it. */
  origin: BundleOrigin;
  /** The dagboards updated, by id. */
  dagboards: string[];
  trusting: boolean;
  onTrust: () => void;
  onCancel: () => void;
}) {
  const { read: source, update, preview } = step;
  const name = originName(source.origin);
  // The bricks and widgets' files it takes
  const taken = takenFiles(update.files);
  const data = update.files.filter(({ kind }) => kind === 'data');
  const widgets = update.files.filter(({ kind }) => kind === 'widget');
  return (
    <TrustDialog
      opened
      name={name}
      files={update.files.filter(({ kind }) => kind !== 'data').map(trustFile)}
      noBricks={t('No changes to Logic Bricks')}
      runtimes={preview.runtimes}
      widgets={takenWidgets(widgets, preview.widgets)}
      missing={preview}
      note={updateNote(origin, source.origin, update.files)}
      findings={
        <>
          {data.length > 0 && <DataFiles files={data} />}
          {widgets.some(({ kept }) => kept) && <KeptWidgets files={widgets} />}
          <CodeFindings
            name={name}
            description={dagboardsDescription(
              updatedDagboards(preview, dagboards)
            )}
            files={takenCode(taken)}
            modules={update.modules}
            update={{
              diff: taken.map(({ diff }) => diff).join(''),
              commits: source.commits ?? [],
            }}
          />
        </>
      }
      trusting={trusting}
      failed={step.failed}
      trustLabel={t('Trust and update')}
      onTrust={onTrust}
      onCancel={onCancel}
    />
  );
}

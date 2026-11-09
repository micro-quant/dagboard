// The trust dialog of the bundle from outside that the app holds, which the preview's banner
// opens, or the source itself when it has no dagboard, with what checks of its Logic Bricks and its
// widgets' scripts and stylesheets find. Trusting it imports it, recording the origin of the source the user added as the
// source of each dagboard it writes, and opens the dagboard the user was looking at.
import { useState } from 'react';
import {
  Code,
  isWidgetCode,
  statusOfRejection,
  type BundleConflicts,
} from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';
import { useQueryClient } from '@tanstack/react-query';

import { useReloadAppearance } from '../../appearance/AppearanceProvider.tsx';
import { useBackend } from '../../backend/BackendProvider.tsx';
import { rejectionMessage } from '../../backend/errors.ts';
import useAppRouter from '../../hooks/useAppRouter.tsx';
import { useScope } from '../../tenant/TenantProvider.tsx';
import { usePersistenceRequest } from '../../workspace-storage/workspace-storage.ts';
import { hasExisting } from '../bundle-preview.ts';
import { ConflictsChoice } from '../ConflictsChoice.tsx';
import {
  refreshImported,
  refreshImportedSettings,
} from '../imported-queries.ts';
import { CodeFindings, dagboardsDescription } from './CodeFindings.tsx';
import { TrustDialog } from './TrustDialog.tsx';
import { useUntrustedStore } from './untrusted-store.ts';

export function BundleTrustDialog() {
  // ** global state ** //
  const { bundles } = useBackend();
  const bundle = useUntrustedStore((state) => state.bundle);
  const review = useUntrustedStore((state) => state.review);
  const queryClient = useQueryClient();
  const reloadAppearance = useReloadAppearance();
  const requestPersistence = usePersistenceRequest();
  const scope = useScope();
  const { push } = useAppRouter();

  // ** local state ** //
  const [conflicts, setConflicts] = useState<BundleConflicts>('skip');
  const [trusting, setTrusting] = useState(false);
  const [note, setNote] = useState<string>();
  const [failed, setFailed] = useState<string>();
  // Each review starts with Keep mine, as an import's preview does: the dialog stays mounted, so a
  // Replace mine picked in a review the user cancelled, or for another file, would otherwise
  // overwrite the workspace's own with no choice made for this one
  const [reviewed, setReviewed] = useState(review);
  if (review !== reviewed) {
    setReviewed(review);
    setConflicts('skip');
  }

  if (!bundles || !bundle) return null;

  // ** handlers ** //
  const close = () => {
    setNote(undefined);
    setFailed(undefined);
    useUntrustedStore.getState().closeReview();
  };

  const trust = async () => {
    setTrusting(true);
    setNote(undefined);
    setFailed(undefined);
    try {
      const result = await bundles.import(bundle.bytes, conflicts, {
        source: bundle.origin,
      });
      refreshImported(queryClient);
      if (result.imported.settings.length > 0) {
        refreshImportedSettings(queryClient);
        reloadAppearance();
      }
      // The workspace now holds work the user chose to keep, so the browser is asked to keep it
      requestPersistence();
      const ids = bundle.untrusted.dagboards.map(({ id }) => id);
      const opened = ids.find((id) => id === review?.dagboard) ?? ids[0];
      useUntrustedStore.getState().discard();
      if (opened !== undefined) {
        push(
          scope.links.storedDashboard(
            scope.rootOrg,
            scope.privateBucket,
            opened
          )
        );
      }
    } catch (error) {
      if ((await statusOfRejection(error))?.code === Code.ALREADY_EXISTS) {
        // Another tab saved one of its ids meanwhile, and nothing was written
        const preview = await bundles
          .preview(bundle.bytes)
          .catch(() => undefined);
        if (preview) {
          useUntrustedStore.setState({ bundle: { ...bundle, preview } });
        }
        setNote(
          t(
            'Nothing was imported: another tab saved part of this file meanwhile. Check the workspace, then trust it again.'
          )
        );
      } else {
        setFailed(await rejectionMessage(error));
      }
    } finally {
      setTrusting(false);
    }
  };

  return (
    <TrustDialog
      opened={review !== null}
      name={bundle.name}
      files={bundle.untrusted.files}
      libraryBricks={bundle.untrusted.libraryBricks}
      runtimes={bundle.preview.runtimes}
      widgets={bundle.untrusted.widgets}
      missing={bundle.preview}
      findings={
        <CodeFindings
          name={bundle.name}
          description={dagboardsDescription(
            bundle.untrusted.dagboards.map(({ id, searchMetadata }) => ({
              id,
              description: searchMetadata?.singleValue.description,
            }))
          )}
          files={bundle.untrusted.files.filter(
            ({ kind, path }) =>
              kind === 'brick' || (kind === 'widget' && isWidgetCode(path))
          )}
        />
      }
      conflicts={
        hasExisting(bundle.preview) ? (
          <ConflictsChoice value={conflicts} onChange={setConflicts} />
        ) : undefined
      }
      trusting={trusting}
      note={note}
      failed={failed}
      onTrust={() => void trust()}
      onCancel={close}
    />
  );
}

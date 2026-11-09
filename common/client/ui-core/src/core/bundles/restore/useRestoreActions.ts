// What the buttons of Restore from a backup do: pick a .zip and preview it, import it with the
// conflicts choice, open the one dagboard it imported, and go to Import from a repo or folder for
// a bundle from outside. An import writes nothing when another tab saved one of the bundle's ids
// meanwhile, and then the bundle is previewed again, with a note that says why.
import { useState } from 'react';
import {
  Code,
  statusOfRejection,
  type BundleConflicts,
  type Bundles,
} from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';
import { useQueryClient } from '@tanstack/react-query';

import { useReloadAppearance } from '../../appearance/AppearanceProvider.tsx';
import { useBackend } from '../../backend/BackendProvider.tsx';
import { rejectionMessage } from '../../backend/errors.ts';
import useAppRouter from '../../hooks/useAppRouter.tsx';
import useOverlayStore from '../../hooks/useOverlayStore.ts';
import { useScope } from '../../tenant/TenantProvider.tsx';
import { usePersistenceRequest } from '../../workspace-storage/workspace-storage.ts';
import {
  refreshImported,
  refreshImportedSettings,
} from '../imported-queries.ts';
import type { Picked, PreviewStep, ShowStep } from './restore-step.ts';
import type { RestoreFlow } from './useRestoreFlow.ts';

interface RestoreActions {
  /** Keep mine or Replace mine, for the import. */
  conflicts: BundleConflicts;
  setConflicts: (conflicts: BundleConflicts) => void;
  /** Reads the file the user picked, in a new flow, and previews it. */
  pick: (file: File | null) => Promise<void>;
  /** Imports the previewed bundle. */
  runImport: (step: PreviewStep) => Promise<void>;
  /** Closes the modal and opens a dagboard the import wrote. */
  open: (dagboard: string) => void;
  /** Opens Import from a repo or folder, on a backend with sources. */
  addSource?: () => void;
}

const savedMeanwhileNote = () =>
  t(
    'Something in this backup was saved in another tab during the import, so nothing was imported. Here is what importing it would do now.'
  );

export function useRestoreActions(
  bundles: Bundles,
  { close, inFlow, begin }: Pick<RestoreFlow, 'close' | 'inFlow' | 'begin'>
): RestoreActions {
  const { sources } = useBackend();
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  const queryClient = useQueryClient();
  const reloadAppearance = useReloadAppearance();
  const scope = useScope();
  const { push } = useAppRouter();
  const requestPersistence = usePersistenceRequest();
  const [conflicts, setConflicts] = useState<BundleConflicts>('skip');

  const showPreview = async (
    picked: Picked,
    show: ShowStep,
    note?: string
  ) => {
    try {
      const preview = await bundles.preview(picked.bytes);
      setConflicts('skip');
      show({ step: 'preview', picked, preview, note });
    } catch (error) {
      show({
        step: 'refused',
        name: picked.name,
        message: await rejectionMessage(error),
      });
    }
  };

  const pick = async (file: File | null) => {
    if (!file) return;
    const show = begin();
    show({ step: 'reading', name: file.name });
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch (error) {
      show({
        step: 'refused',
        name: file.name,
        message: await rejectionMessage(error),
      });
      return;
    }
    await showPreview({ name: file.name, bytes }, show);
  };

  const runImport = async (step: PreviewStep) => {
    const show = inFlow();
    show({ ...step, importing: true, note: undefined, failed: undefined });
    try {
      const result = await bundles.import(step.picked.bytes, conflicts);
      refreshImported(queryClient);
      if (result.imported.settings.length > 0) {
        // The new look shows at once
        refreshImportedSettings(queryClient);
        reloadAppearance();
      }
      // The workspace now holds the user's own work, so the browser is asked to keep it
      requestPersistence();
      show({ step: 'imported', result });
    } catch (error) {
      if ((await statusOfRejection(error))?.code === Code.ALREADY_EXISTS) {
        // Another tab saved one of the bundle's ids meanwhile, and nothing was written
        await showPreview(step.picked, show, savedMeanwhileNote());
        return;
      }
      show({ ...step, importing: false, failed: await rejectionMessage(error) });
    }
  };

  const open = (dagboard: string) => {
    close();
    push(
      scope.links.storedDashboard(scope.rootOrg, scope.privateBucket, dagboard)
    );
  };

  const addSource = sources
    ? () => setActiveOverlay({ type: 'addSource' })
    : undefined;

  return { conflicts, setConflicts, pick, runImport, open, addSource };
}

// What the code import's steps do: convert what the user picked, cancel, start over, set another
// key after the vendor refused one, and, for the result, import or keep it, or discard it.
import { useState } from 'react';
import {
  Code,
  CODE_IMPORT_LIMITS,
  statusOfRejection,
  type BundleConflicts,
  type Bundles,
  type CodeImport,
  type CodeImportOperation,
} from '@microquant/api-core';
import { displayText } from '@microquant/contracts/names';
import { formatList, t } from '@microquant/model/core/i18n/locale';
import { useQueryClient } from '@tanstack/react-query';

import { isAiKeyRefused, rejectionMessage } from '../backend/errors.ts';
import { refreshImported } from '../bundles/imported-queries.ts';
import useAppRouter from '../hooks/useAppRouter.tsx';
import { useShellSlotsIfAny } from '../layouts/main-layout/ShellSlots.tsx';
import { useScope } from '../tenant/TenantProvider.tsx';
import { usePersistenceRequest } from '../workspace-storage/workspace-storage.ts';
import {
  conversionKind,
  convertedName,
  convertibleOf,
  convertPicked,
  problemOf,
} from './conversion.ts';
import { dearRange, estimatePicked } from './conversion/cost.ts';
import { PICK, resultStep } from './convert-step.ts';
import type { ConvertFlow } from './useConvertFlow.ts';

/** Why the import left out the converted dagboard: the user kept their own of that name. */
function keptOwnNote(dagboard: string, bricks: string[]): string {
  return bricks.length === 0
    ? t(
        "You kept your own {name}, so the converted one wasn't imported. Choose Replace mine to import it.",
        { name: dagboard }
      )
    : t(
        "You kept your own {name}, so the converted one wasn't imported, but its Logic Bricks were: {bricks}. Choose Replace mine to import it.",
        {
          name: dagboard,
          bricks: formatList(bricks.map((id) => displayText(id))),
        }
      );
}

export function useConvertActions({
  codeImport,
  bundles,
  flow,
}: {
  codeImport: CodeImport;
  bundles?: Bundles;
  flow: ConvertFlow;
}) {
  const queryClient = useQueryClient();
  const scope = useScope();
  const { push } = useAppRouter();
  const requestPersistence = usePersistenceRequest();
  const { track } = useShellSlotsIfAny();
  // The review's choice for what the bundle has that the workspace has already
  const [conflicts, setConflicts] = useState<BundleConflicts>('skip');
  const { step, setStep, picked, stop, close, inFlow, begin, accepted } = flow;

  const openDagboard = (dagboard: string) =>
    push(
      scope.links.storedDashboard(scope.rootOrg, scope.privateBucket, dagboard)
    );

  // `confirmed` once the user saw what it may cost: a dear conversion asks first
  const convert = async (confirmed = false) => {
    const convertible = convertibleOf(picked);
    if (
      !convertible ||
      problemOf(picked, codeImport.limits ?? CODE_IMPORT_LIMITS)
    )
      return;
    if (!confirmed) {
      const estimating = begin();
      const range = dearRange(
        await estimatePicked(
          codeImport,
          convertible,
          scope.assistant,
          estimating.signal
        )
      );
      estimating.end();
      // Closed, or started again, meanwhile
      if (estimating.signal.aborted) return;
      if (range) {
        estimating.show({ step: 'confirm-cost', ...range });
        return;
      }
    }
    const { show, signal, end } = begin();
    const operations: CodeImportOperation[] = [];
    const name = convertedName(convertible);
    show({ step: 'converting', name, operations });
    try {
      const result = await convertPicked(
        codeImport,
        convertible,
        scope.assistant,
        (operation) => {
          operations.push(operation);
          show({ step: 'converting', name, operations: [...operations] });
        },
        signal
      );
      const next = await resultStep(result, bundles, queryClient);
      setConflicts('skip');
      show(next);
    } catch (error) {
      show({
        step: 'failed',
        message: await rejectionMessage(error),
        keyRefused: await isAiKeyRefused(error),
      });
    } finally {
      end();
    }
  };

  const cancel = () => {
    stop();
    setStep({
      step: 'pick',
      note: t('The conversion was cancelled, and nothing was saved.'),
    });
  };

  const startOver = () => {
    stop();
    setStep(PICK);
  };

  const confirmCost = () => void convert(true);

  // A refused key is set again in the edition's setup, over the same pick
  const askForKey = (message: string) => setStep({ step: 'key', message });

  const backFromKey = (message: string) =>
    setStep({ step: 'failed', message, keyRefused: true });

  const keyLinked = () =>
    setStep({
      step: 'pick',
      note: t('The new key is saved. Convert again.'),
    });

  const keep = () => {
    if (step.step !== 'saved') return;
    accepted(step);
    track?.('Conversion done', { kind: conversionKind(picked) });
    close();
    openDagboard(step.report.dagboard);
  };

  const discard = async () => {
    if (step.step !== 'saved' || !codeImport.discard) return;
    const show = inFlow();
    show({ ...step, discarding: true, failed: undefined });
    try {
      await codeImport.discard(step.saved);
      refreshImported(queryClient);
      show({
        step: 'pick',
        note: t('The converted {name} and its Logic Bricks were deleted.', {
          name: step.report.dagboard,
        }),
      });
    } catch (error) {
      show({
        ...step,
        discarding: false,
        failed: await rejectionMessage(error),
      });
    }
  };

  const runImport = async () => {
    if (step.step !== 'review' || !bundles) return;
    const show = inFlow();
    show({ ...step, importing: true, note: undefined, failed: undefined });
    const { dagboard } = step.report;
    try {
      const result = await bundles.import(step.bundle, conflicts);
      refreshImported(queryClient);
      // The workspace now holds the user's own work, so the browser is asked to keep it
      requestPersistence();
      if (result.imported.dagboards.includes(dagboard)) {
        accepted(step);
        track?.('Conversion done', { kind: conversionKind(picked) });
        close();
        openDagboard(dagboard);
        return;
      }
      // The bricks it wrote are new, so they're imported even when the dagboard isn't
      show({
        ...step,
        importing: false,
        note: keptOwnNote(dagboard, result.imported.functions),
      });
    } catch (error) {
      if ((await statusOfRejection(error))?.code !== Code.ALREADY_EXISTS) {
        show({
          ...step,
          importing: false,
          failed: await rejectionMessage(error),
        });
        return;
      }
      // Another tab saved one of the bundle's ids meanwhile, and nothing was written
      try {
        const preview = await bundles.preview(step.bundle);
        show({
          ...step,
          preview,
          importing: false,
          note: t(
            'Something in this dagboard was saved in another tab during the import, so nothing was imported. Here is what importing it would do now.'
          ),
        });
      } catch (again) {
        show({
          ...step,
          importing: false,
          failed: await rejectionMessage(again),
        });
      }
    }
  };

  return {
    conflicts,
    setConflicts,
    convert,
    confirmCost,
    cancel,
    startOver,
    askForKey,
    backFromKey,
    keyLinked,
    keep,
    discard,
    runImport,
  };
}

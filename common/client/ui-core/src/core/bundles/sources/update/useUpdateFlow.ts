// The state of a source's update across its steps: the step it shows, whether the update is being
// written, and the flow that a read's answers belong to. Each read starts a flow, and closing ends
// it, so an answer for an earlier flow is dropped. A repo and a drive's folder are read again as
// the modal opens, and a folder once the user picks it again.
import { useEffect, useRef, useState } from 'react';
import type {
  BundleOrigin,
  Bundles,
  SourceRead,
  Sources,
} from '@microquant/api-core';
import { useQueryClient } from '@tanstack/react-query';

import { rejectionMessage } from '../../../backend/errors.ts';
import useOverlayStore from '../../../hooks/useOverlayStore.ts';
import { refreshImported } from '../../imported-queries.ts';
import { driveNeed, sourceDrive } from '../drives.tsx';
import { readAgain, type Reading, type Step } from './update-step.ts';

export interface UpdateFlow {
  step: Step;
  trusting: boolean;
  /** Reads the source again, and what the update would change, unless the user closed it meanwhile. */
  read: (reading: Reading) => Promise<void>;
  /** Ends the flow and closes the modal. */
  close: () => void;
  /** Writes the update, or, for a source that changes none of the files, the commit it's at now. */
  trust: (source: SourceRead) => Promise<void>;
}

export function useUpdateFlow({
  bundles,
  sources,
  origin,
  dagboards,
}: {
  bundles: Bundles;
  sources: Sources;
  origin: BundleOrigin;
  dagboards: string[];
}): UpdateFlow {
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  const queryClient = useQueryClient();
  const readsAtOnce = origin.kind === 'git' || origin.kind === 'drive';
  const [step, setStep] = useState<Step>(
    readsAtOnce ? { step: 'reading' } : { step: 'pick' }
  );
  const [trusting, setTrusting] = useState(false);
  // Each read starts a flow, and closing ends it: an answer for an earlier flow is dropped
  const flow = useRef(0);

  const read = async (reading: Reading) => {
    const current = ++flow.current;
    const inFlow = () => current === flow.current;
    setStep({ step: 'reading' });
    try {
      const source = await reading();
      if (!inFlow()) return;
      if (source === undefined) {
        setStep({ step: 'pick' });
        return;
      }
      const [update, preview] = await Promise.all([
        bundles.update({
          dagboards,
          origin: source.origin,
          bundle: source.bundle,
          untrusted: true,
        }),
        bundles.preview(source.bundle),
      ]);
      if (!inFlow()) return;
      setStep(
        update.files.length === 0
          ? { step: 'current', read: source }
          : { step: 'review', read: source, update, preview }
      );
    } catch (error) {
      const drive =
        origin.kind === 'drive'
          ? sourceDrive(sources.drives, origin.drive)
          : undefined;
      const need = drive && (await driveNeed(error, drive));
      if (inFlow()) {
        setStep(
          need
            ? { step: 'pick', need }
            : { step: 'pick', failed: await rejectionMessage(error) }
        );
      }
    }
  };

  // A repo and a drive's folder are read again at once, and a folder once the user picks it again
  useEffect(() => {
    if (readsAtOnce) {
      void read(() => readAgain(sources, origin));
    }
    return () => {
      flow.current++;
    };
  }, []);

  const close = () => {
    flow.current++;
    setActiveOverlay(null);
  };

  const trust = async (source: SourceRead) => {
    setTrusting(true);
    try {
      await bundles.update({
        dagboards,
        origin: source.origin,
        bundle: source.bundle,
      });
      refreshImported(queryClient);
      close();
    } catch (error) {
      const failed = await rejectionMessage(error);
      setStep((step) =>
        step.step === 'review' ? { ...step, failed } : { step: 'pick', failed }
      );
      setTrusting(false);
    }
  };

  return { step, trusting, read, close, trust };
}

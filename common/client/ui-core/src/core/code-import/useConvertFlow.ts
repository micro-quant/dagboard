// The code import's modal state across its steps: the step it shows, what the user picked, and the
// flow that the steps' answers belong to. Each conversion starts a flow, and closing ends it, so an
// answer for an earlier flow is dropped.
import { useEffect, useRef, useState } from 'react';
import type { Bundles, CodeImportSaved } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';
import { useQueryClient } from '@tanstack/react-query';

import { rejectionMessage } from '../backend/errors.ts';
import useOverlayStore from '../hooks/useOverlayStore.ts';
import { NOTHING_PICKED, type Picked } from './conversion.ts';
import { PICK, resultStep, type Step } from './convert-step.ts';
import { usePanelConversion } from './usePanelConversion.ts';

/** Shows a step, unless the flow it belongs to has ended. */
type ShowStep = (next: Step) => void;

/** A conversion's flow, as `begin` starts it. */
interface Run {
  show: ShowStep;
  /** Aborted when the flow ends. */
  signal: AbortSignal;
  /** Says the conversion has ended, so ending the flow has nothing to abort. */
  end: () => void;
}

export interface ConvertFlow {
  step: Step;
  setStep: (step: Step) => void;
  picked: Picked;
  setPicked: (picked: Picked) => void;
  /** Ends the current flow, and aborts its conversion if one is running. */
  stop: () => void;
  /** Ends the flow, clears the step and the pick, and closes the modal. */
  close: () => void;
  /** Shows the steps of the flow that is current now, and drops them once it ends. */
  inFlow: () => ShowStep;
  /** Ends the current flow and starts a conversion's, which `stop` aborts. */
  begin: () => Run;
  /** Says that the review imported or kept this result. */
  accepted: (result: { bundle?: Uint8Array; saved?: CodeImportSaved }) => void;
}

const handedOffLost = () =>
  t("The file didn't arrive, or took too long. Choose it again here.");

/**
 * The modal's flow. What the user gave elsewhere, such as on the dagboard.ai site, is what they
 * picked, and a conversion the assistant's panel ran opens at its result.
 */
export function useConvertFlow(bundles: Bundles | undefined): ConvertFlow {
  const handedOff = useOverlayStore((state) =>
    state.activeOverlay?.type === 'convertCode'
      ? state.activeOverlay.handedOff
      : undefined
  );
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  const queryClient = useQueryClient();

  const [step, setStep] = useState<Step>(PICK);
  const [picked, setPicked] = useState<Picked>(NOTHING_PICKED);
  const flow = useRef(0);
  const running = useRef<AbortController | undefined>(undefined);

  const stop = () => {
    flow.current++;
    running.current?.abort(
      new DOMException('The conversion was cancelled', 'AbortError')
    );
    running.current = undefined;
  };

  const close = () => {
    stop();
    setStep(PICK);
    setPicked(NOTHING_PICKED);
    setActiveOverlay(null);
  };

  const inFlow = (): ShowStep => {
    const current = flow.current;
    return (next) => current === flow.current && setStep(next);
  };

  const begin = (): Run => {
    stop();
    const show = inFlow();
    const controller = new AbortController();
    running.current = controller;
    return {
      show,
      signal: controller.signal,
      end: () => {
        if (running.current === controller) running.current = undefined;
      },
    };
  };

  useEffect(() => {
    if (handedOff === undefined) return;
    const { code, repo, data = [], prompt, converted } = handedOff;
    setPicked({ code, repo, data, prompt });
    if (!converted) {
      setStep(code || repo ? PICK : { step: 'pick', note: handedOffLost() });
      return;
    }
    stop();
    const show = inFlow();
    show({ step: 'opening' });
    resultStep(converted, bundles, queryClient)
      .then(show)
      .catch(async (error: unknown) =>
        show({ step: 'failed', message: await rejectionMessage(error) })
      );
  }, [handedOff]);

  // Once the review imports or keeps what the panel converted, the panel says so
  const accepted: ConvertFlow['accepted'] = (result) => {
    const { converted } = handedOff ?? {};
    if (
      converted &&
      (result.bundle === converted.bundle || result.saved === converted.saved)
    ) {
      usePanelConversion.getState().accept();
    }
  };

  return {
    step,
    setStep,
    picked,
    setPicked,
    stop,
    close,
    inFlow,
    begin,
    accepted,
  };
}

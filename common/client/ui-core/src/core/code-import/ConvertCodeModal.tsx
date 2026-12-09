// Converting a notebook, a Python module, a project's zip, an Excel workbook or a CSV
// file alone into a dagboard, in one modal, for a backend that converts
// code (convertsCode). The edition's key form comes first while the assistant isn't ready. The user
// picks the code and the data files it reads, or a workbook, which holds its data, or a CSV file,
// which is its data, or, on a backend that reads repos, gives a public GitHub repo's URL, or a
// folder's, in place of the code, and a prompt, or starts from a file and a prompt they
// gave elsewhere (the overlay's handedOff), under a line saying what the AI vendor gets;
// then, when it may cost more than a conversion runs without asking, what it may cost, with
// Convert to go on; then sees each operation of the conversion as it ends, with Cancel; then
// reviews the conversion's report, which names the repo and the commit it read. On a backend with bundles, the report is
// above its bundle's preview, what it holds and what of it the workspace has, with keep or replace: Import saves
// the dagboard and opens it, and closing saves nothing. On a backend without drafts, such as
// studio's, the conversion is already saved in the user's private folder: Keep opens
// it, Discard deletes it with its Logic Bricks, and closing keeps it. A conversion the assistant's
// panel ran, from the single-user prompt's files, opens at that report, and the panel says
// once it's imported or kept. A backend's limits say which types of code it takes (conversion.ts).
// Like the bundles' modal, it reports inline and shows no Iconify icon.
// A screen reader hears the conversion start and end from a status region there from the start,
// and each step that replaces the last gives the focus to its main button, where the focus went
// with the button that started it.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Modal, VisuallyHidden } from '@mantine/core';
import {
  CODE_IMPORT_LIMITS,
  type Bundles,
  type CodeImport,
} from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import { useBackend } from '../backend/BackendProvider.tsx';
import useOverlayStore from '../hooks/useOverlayStore.ts';
import { useShellSlots } from '../layouts/main-layout/ShellSlots.tsx';
import { refocusIfLost, useFocusChecks } from '../utils/menu-focus.ts';
import { BundleReview } from './BundleReview.tsx';
import { isSheet } from './conversion.ts';
import type { Step } from './convert-step.ts';
import {
  ConversionFailed,
  KeyRefused,
  NoDagboard,
} from './ConversionFailed.tsx';
import {
  ConfirmCost,
  ConversionProgress,
  OpeningReview,
} from './ConversionProgress.tsx';
import { PickForm } from './PickForm.tsx';
import { SavedReview } from './SavedReview.tsx';
import { useCodeImportStore } from './useCodeImportStore.ts';
import { useConvertActions } from './useConvertActions.ts';
import { useConvertFlow, type ConvertFlow } from './useConvertFlow.ts';

// For an edition whose assistant needs nothing first
const useAlwaysReady = () => true;

export default function ConvertCodeModal() {
  const { codeImport, bundles } = useBackend();
  const { assistantSetup } = useShellSlots();
  const ready = (assistantSetup?.useReady ?? useAlwaysReady)();
  // Until the assistant is ready, the modal is the edition's setup dialog, then the conversion
  const setup = ready ? undefined : assistantSetup?.dialog;
  const opened = useOverlayStore(
    (state) => state.activeOverlay?.type === 'convertCode'
  );
  // For the main menu's entry, and the sidebar's New's
  useEffect(() => {
    useCodeImportStore.setState({ available: true });
    return () => useCodeImportStore.setState({ available: false });
  }, []);
  const flow = useConvertFlow(bundles);

  if (!codeImport) return null;

  return (
    <Modal
      opened={opened}
      onClose={flow.close}
      title={setup ? setup.title : t('Convert a notebook or code')}
      size="lg"
    >
      {setup ? (
        <setup.Form
          action={t('Continue')}
          dismiss={t('Not now')}
          onDismiss={flow.close}
        />
      ) : (
        <>
          <ConversionStatus step={flow.step} />
          <StepView step={flow.step} opened={opened}>
            <ConvertSteps codeImport={codeImport} bundles={bundles} flow={flow} />
          </StepView>
        </>
      )}
    </Modal>
  );
}

/**
 * The conversion as screen readers hear it, from a polite status region there from the start, so
 * each change is said: that it converts, then the report's summary once the review shows. A
 * failure, or an answer with no dagboard, is said by its alert.
 */
function ConversionStatus({ step }: { step: Step }) {
  const [said, setSaid] = useState('');
  const name = step.step === 'converting' ? step.name : undefined;
  const summary =
    step.step === 'review' || step.step === 'saved'
      ? step.report.summary
      : undefined;
  // Set once the region is on the page, and only as the step changes, not with each operation
  useEffect(() => {
    setSaid(
      name !== undefined
        ? t('Converting {name}…', { name })
        : (summary ?? '')
    );
  }, [name, summary]);
  return (
    <VisuallyHidden role="status" data-testid="code-import-status">
      {said}
    </VisuallyHidden>
  );
}

/**
 * The step shown, whose main button, marked `data-step-action`, takes the focus where it fell to
 * the page as the step before went: Convert goes as the conversion starts, Cancel as it ends, and
 * the next Tab would start again from the top of the page.
 */
function StepView({
  step,
  opened,
  children,
}: {
  step: Step;
  /** False while the modal closes, as its steps go back to the first */
  opened: boolean;
  children: ReactNode;
}) {
  const view = useRef<HTMLDivElement>(null);
  const keepFocus = useFocusChecks();
  const shown = useRef(step.step);
  useEffect(() => {
    // The first step is the modal's to focus as it opens
    if (shown.current === step.step) return;
    shown.current = step.step;
    if (!opened) return;
    keepFocus(() =>
      refocusIfLost(() => [
        view.current?.querySelector<HTMLElement>('[data-step-action]'),
      ])
    );
  }, [step.step]);
  return <div ref={view}>{children}</div>;
}

/** The flow's current step, with what each of its buttons does. */
function ConvertSteps({
  codeImport,
  bundles,
  flow,
}: {
  codeImport: CodeImport;
  bundles?: Bundles;
  flow: ConvertFlow;
}) {
  const { assistantSetup } = useShellSlots();
  const actions = useConvertActions({ codeImport, bundles, flow });
  const { step, picked, close } = flow;
  const sheet = picked.code !== null && isSheet(picked.code.name);

  switch (step.step) {
    case 'pick':
      return (
        <PickForm
          picked={picked}
          setPicked={flow.setPicked}
          note={step.note}
          limits={codeImport.limits ?? CODE_IMPORT_LIMITS}
          saves={codeImport.discard !== undefined}
          repos={codeImport.convertRepo !== undefined}
          onConvert={() => void actions.convert()}
        />
      );

    case 'opening':
      return <OpeningReview />;

    case 'confirm-cost':
      return (
        <ConfirmCost
          low={step.low}
          high={step.high}
          onBack={actions.startOver}
          onConvert={actions.confirmCost}
        />
      );

    case 'converting':
      return (
        <ConversionProgress
          name={step.name}
          operations={step.operations}
          onCancel={actions.cancel}
        />
      );

    case 'gave-up':
      return (
        <NoDagboard
          answer={step.answer}
          onClose={close}
          onTryAgain={actions.startOver}
        />
      );

    case 'failed':
      return (
        <ConversionFailed
          message={step.message}
          onClose={close}
          onTryAgain={actions.startOver}
          onSetKey={
            step.keyRefused && assistantSetup !== undefined
              ? () => actions.askForKey(step.message)
              : undefined
          }
        />
      );

    case 'key': {
      if (!assistantSetup) return null;
      const { message } = step;
      return (
        <KeyRefused
          message={message}
          Form={assistantSetup.dialog.Form}
          onBack={() => actions.backFromKey(message)}
          onLinked={actions.keyLinked}
        />
      );
    }

    case 'review':
      return (
        <BundleReview
          step={step}
          sheet={sheet}
          conflicts={actions.conflicts}
          onConflicts={actions.setConflicts}
          onStartOver={actions.startOver}
          onImport={() => void actions.runImport()}
        />
      );

    case 'saved':
      return (
        <SavedReview
          step={step}
          sheet={sheet}
          onDiscard={() => void actions.discard()}
          onKeep={actions.keep}
        />
      );
  }
}

import { t } from '@microquant/model/core/i18n/locale';
import { useEffect, useRef, useState } from 'react';
import { useMediaQuery } from '@mantine/hooks';
import type { FunctionInfoJson } from '@microquant/contracts/shared/faasd';

import {
  useAssistantNeedsSetup,
  useHasAssistant,
} from '../../core/ai-assistant/hooks/useAskAssistant.ts';
import useAppRouter from '../../core/hooks/useAppRouter.tsx';
import { NARROW } from '../../core/layouts/main-layout/drawers/drawer-store.ts';
import {
  useShellSlotsIfAny,
  type SavePicker,
} from '../../core/layouts/main-layout/ShellSlots.tsx';
import { useHasShareTab } from '../../dashboards/toolbar/ShareTabDialog.tsx';
import type { NewBrickKind } from '../brick-draft.ts';
import { useConsoleLogs } from '../components/BrickConsole.tsx';
import type { MonacoEditorRef } from '../components/editor/MonacoEditor.tsx';
import { useBrickBarActions } from '../hooks/useBrickBarActions.ts';
import { useBrickDelete } from '../hooks/useBrickDelete.ts';
import { useBrickHotkeys } from '../hooks/useBrickHotkeys.ts';
import {
  useBrickInputs,
  useFixtureInputs,
  useKeptInputValues,
} from '../hooks/useBrickInputs.ts';
import { useBrickLanguage } from '../hooks/useBrickLanguage.ts';
import { useBrickRun } from '../hooks/useBrickRun.ts';
import { useBrickSave } from '../hooks/useBrickSave.tsx';
import { useBrickSwitch } from '../hooks/useBrickSwitch.ts';
import { useCodeDescription } from '../hooks/useCodeDescription.ts';
import { useEditedBrick } from '../hooks/useEditedBrick.ts';
import { useNewBrickStart } from '../hooks/useNewBrickStart.ts';
import { useOpenedBrick } from '../hooks/useOpenedBrick.ts';
import { useSuggestedCode } from '../hooks/useSuggestedCode.ts';
import { useUnsavedCode } from '../hooks/useUnsavedCode.ts';
import {
  getButtonDisabledStates,
  shortcutRuns,
} from '../utils/disabled-buttons-util.ts';

/** No runtime to pick: a brick keeps its runtime, or gets the first one the catalogue lists. */
const useNoRuntimePicker = (): SavePicker | undefined => undefined;

/** The search of a new brick's page that names another page at its path: its kind. */
const NEW_BRICK_SEARCH = ['kind'];

/** What the brick page shows and does, as {@link useBrickPage} returns it. */
export type BrickPage = ReturnType<typeof useBrickPage>;

/**
 * The brick page's state: the opened brick and its edits, its inputs, language, runs, description,
 * suggested code, saves and deletion, and its bar's actions and keys. Its effects run in the order
 * of its hooks, so a brick's start, its inputs and its runs follow one another as they're listed.
 */
export function useBrickPage({
  functionId,
  functionInfo,
  loadDataHash,
  startKind,
}: {
  functionId: string;
  functionInfo: FunctionInfoJson;
  loadDataHash: string | undefined;
  /** The kind of brick a new brick's URL starts it as, else a Logic Brick. */
  startKind: NewBrickKind | undefined;
}) {
  const { fnInfo, readOnlySource, pinned, readOnly, hasSave, isLinkBrick } =
    useOpenedBrick(functionId, functionInfo, startKind);

  const { savePickers: { useRuntime = useNoRuntimePicker } = {} } =
    useShellSlotsIfAny();
  const hasAssistant = useHasAssistant();
  // Until the assistant is set up, Suggest Code's panel leads to its setup in place of the prompt
  const assistantNeedsSetup = useAssistantNeedsSetup();
  const suggestCodeLabel = assistantNeedsSetup
    ? t('Set up AI to suggest code')
    : t('Suggest Code');
  const hasShareTab = useHasShareTab();
  const runtimePicker = useRuntime();

  // The brick as the page edits it, which follows the stored one, as a folder's sync brings it in,
  // unless the page has unsaved edits, which it keeps until the user chooses
  const {
    edited: functionNode,
    setEdited: setFunctionNode,
    changed: changedElsewhere,
    loadChanged,
    keepEdits,
    editedOf,
  } = useEditedBrick(functionId, functionInfo);
  const [isWaitingToValidate, setIsWaitingToValidate] = useState(false);
  // Set as a save moves the page to the brick it saved, under its new name, until the page edits it
  const [isOpeningSaved, setIsOpeningSaved] = useState(false);
  useEffect(() => setIsOpeningSaved(false), [editedOf]);
  // The page's starts on a brick, counted: the inputs' fields start again with each, and not as a
  // save moves the page to the brick it saved, whose inputs keep their values, so a field the user
  // is in as the saved brick opens keeps their focus, and what they type next
  const [inputsStart, setInputsStart] = useState(0);
  const [codeHasError, setCodeHasError] = useState(false);
  // A saved brick's Share, where the edition has a share tab: the tab, for the brick's space
  const [sharing, setSharing] = useState(false);
  const onShare =
    hasShareTab && functionId !== '' ? () => setSharing(true) : undefined;
  const monacoEditorRef = useRef<MonacoEditorRef>(null);
  const {
    logs: consoleLogs,
    status: consoleStatus,
    log,
    clear: clearConsole,
  } = useConsoleLogs();

  const { isCodeDirty, hasUnsavedCode, setStartCode, editorDocument } =
    useUnsavedCode(functionId, functionInfo?.code, functionNode?.code, editedOf);
  // A new brick's other kind is another page, as its template replaces the code
  const { push: navigateTo } = useAppRouter(hasUnsavedCode, NEW_BRICK_SEARCH);
  const {
    signature,
    namedValues,
    setNamedValues,
    inputErrors,
    setInputErrors,
    validateField,
    onValidationChange,
    hasInputErrors,
  } = useBrickInputs(functionNode?.metadata);
  const { languages, fnEnvironment, fnLanguage, onLanguageChange } =
    useBrickLanguage({
      functionId,
      functionInfo,
      runtimePicker,
      setFunctionNode,
      setStartCode,
    });

  const runs = useBrickRun({
    functionId,
    code: functionNode.code,
    outputs: functionNode.metadata?.outputs,
    // Unknown until the stored brick is read, as just after a new brick's first save
    isCodeDirty: functionInfo === undefined ? undefined : isCodeDirty,
    fnEnvironment,
    log,
  });
  const description = useCodeDescription({
    functionId,
    functionInfo,
    fnEnvironment,
    code: functionNode.code,
    setFunctionNode,
    canRunUnsaved: runs.canRunUnsaved,
    setCanRunUnsaved: runs.setCanRunUnsaved,
  });
  const suggestions = useSuggestedCode({
    functionId,
    startKind,
    fnEnvironment,
    fnLanguage,
    isLinkBrick,
    setFunctionNode,
  });
  useNewBrickStart({
    functionId,
    startKind,
    fnEnvironment,
    fnLanguage,
    setFunctionNode,
    setStartCode,
    codeRef: description.codeRef,
    describe: description.describe,
    suggest: suggestions.suggest,
    newVisit: suggestions.newVisit,
  });

  const {
    suggestCode,
    save,
    run,
    delete: deleteBtnState,
  } = getButtonDisabledStates({
    codeHasError,
    isComputing: runs.isComputing,
    isFetching: suggestions.isFetching,
    isWaitingToValidate,
    fnInfo,
    isCodeDirty,
    hasInputErrors,
    canRunUnsaved: runs.canRunUnsaved,
    isDescribing: description.isDescribing,
    describeError: description.describeError,
    readOnly,
    isOpeningSaved,
  });

  const saves = useBrickSave({
    functionId,
    functionInfo,
    fnInfo,
    fnEnvironment,
    runtimePicker,
    code: functionNode.code,
    setFunctionNode,
    setPreviewCode: runs.setPreviewCode,
    log,
    navigateTo,
    lastRunRef: runs.lastRunRef,
    namedValues,
    runDisabled: run.isDisabled,
    run: runs.run,
    setOpeningSaved: setIsOpeningSaved,
  });
  const { remove, isDeleting } = useBrickDelete(functionId, navigateTo);

  // On a phone the code, the suggested code and the run section stack, each the screen's width,
  // rather than share it side by side
  const stacked =
    useMediaQuery(NARROW, false, { getInitialValueInEffect: false }) ?? false;
  useBrickBarActions({
    name: functionId,
    run,
    isComputing: runs.isComputing,
    onRun: () => runs.run(namedValues),
    onStop: runs.abort,
    // A read-only or pinned brick's code never changes in place, so its page saves nothing
    ...(hasSave && { save }),
    isSaving: saves.isSaving,
    onSave: saves.openSaveModal,
    remove: deleteBtnState,
    isDeleting,
    onDelete: remove,
    onShare,
  });

  useBrickSwitch({
    editedOf,
    savedTo: saves.savedTo,
    startAgain: () => {
      runs.reset();
      clearConsole();
      setNamedValues(signature?.inputs);
      setInputErrors({});
      setInputsStart((start) => start + 1);
    },
    stop: runs.stopRuns,
  });
  useKeptInputValues(signature?.inputs, setNamedValues);
  useBrickHotkeys(
    {
      save: () => {
        if (save.isDisabled) return;
        saves.saveWithKey();
      },
      run: () => {
        if (!shortcutRuns({ runDisabled: run.isDisabled, isComputing: runs.isComputing }))
          return;
        runs.run(namedValues);
      },
    },
    (key) => isWaitingToValidate || (key === 'run' && description.isDescribing)
  );
  useFixtureInputs(functionId, loadDataHash, signature?.inputs, setNamedValues);

  return {
    fnInfo,
    readOnlySource,
    pinned,
    readOnly,
    hasSave,
    hasAssistant,
    suggestCodeLabel,
    functionNode,
    setFunctionNode,
    changedElsewhere,
    loadChanged,
    keepEdits,
    editedOf,
    inputsOf: String(inputsStart),
    isWaitingToValidate,
    setIsWaitingToValidate,
    setCodeHasError,
    sharing,
    setSharing,
    onShare,
    monacoEditorRef,
    consoleLogs,
    consoleStatus,
    clearConsole,
    editorDocument,
    signature,
    namedValues,
    setNamedValues,
    inputErrors,
    validateField,
    onValidationChange,
    languages,
    fnEnvironment,
    fnLanguage,
    onLanguageChange,
    runs,
    description,
    suggestions,
    suggestCode,
    save,
    run,
    deleteBtnState,
    saves,
    remove,
    isDeleting,
    stacked,
  };
}

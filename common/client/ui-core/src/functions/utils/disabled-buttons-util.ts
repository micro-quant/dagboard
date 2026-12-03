import { t } from '@microquant/model/core/i18n/locale';
import type { FunctionInfo } from './fn-utils.ts';

export interface ButtonStatesParams {
  codeHasError: boolean;
  isComputing: boolean;
  isFetching: boolean;
  isWaitingToValidate: boolean;
  fnInfo: FunctionInfo;
  isCodeDirty: boolean;
  hasInputErrors: boolean;
  /**
   * Whether Run runs code that isn't saved, which the backend may not do yet: then the brick
   * must be saved, with no changes, to run. Default: true.
   */
  canRunUnsaved?: boolean;
  /** Whether the code's inputs and outputs are being read, after it passed its syntax check. */
  isDescribing?: boolean;
  /** Why the code's inputs and outputs can't be read, such as there being no handle() to run. */
  describeError?: string | null;
  /**
   * Whether the brick saves nothing where it is, as a read-only source's brick and a brick pinned to
   * a git commit don't: its code isn't saved, deleted or replaced by suggested code there.
   */
  readOnly?: boolean;
  /**
   * Whether a save moved the page to the brick it saved, which the page doesn't show yet. Run waits
   * for it: a click would reach the page it leaves, or a Run that turns off a moment later, as the
   * saved brick's page checks its code again.
   */
  isOpeningSaved?: boolean;
}

export type DisabledButtonState = { isDisabled: boolean; reasons: string[] };

type DisabledButtonStates = Record<
  'save' | 'delete' | 'suggestCode' | 'run',
  DisabledButtonState
>;

export function getButtonDisabledStates({
  codeHasError,
  isComputing,
  isFetching,
  isWaitingToValidate,
  fnInfo,
  isCodeDirty,
  hasInputErrors,
  canRunUnsaved = true,
  isDescribing = false,
  describeError = null,
  readOnly = false,
  isOpeningSaved = false,
}: ButtonStatesParams): DisabledButtonStates {
  // Save button reasons
  const saveReasons: string[] = [];
  if (readOnly) saveReasons.push(t('Logic Brick is read-only'));
  if (isComputing) saveReasons.push(t('A computation is currently running'));
  if (isFetching) saveReasons.push(t('Data is currently being fetched'));
  if (isWaitingToValidate) saveReasons.push(t('Validation is in progress'));

  // Delete button reasons
  const deleteReasons: string[] = [];
  if (fnInfo.name === '') deleteReasons.push(t('Logic Brick has not been saved'));
  if (isComputing) deleteReasons.push(t('A computation is currently running'));
  if (isFetching) deleteReasons.push(t('Data is currently being fetched'));
  if (fnInfo.type === 'permanent')
    deleteReasons.push(t('Logic Brick is not user-defined'));
  if (readOnly) deleteReasons.push(t('Logic Brick is read-only'));

  // Suggest code button reasons
  const suggestCodeReasons: string[] = [];
  if (readOnly) suggestCodeReasons.push(t('Logic Brick is read-only'));
  if (isComputing)
    suggestCodeReasons.push(t('A computation is currently running'));
  if (isFetching) suggestCodeReasons.push(t('Data is currently being fetched'));

  // Run button reasons. Run runs the editor's code, saved or not, where the backend can
  const runReasons: string[] = [];
  if (!canRunUnsaved && fnInfo.name === '')
    runReasons.push(t('Logic Brick has not been saved'));
  if (!canRunUnsaved && isCodeDirty) runReasons.push(t('Unsaved code changes'));
  if (isFetching) runReasons.push(t('Data is currently being fetched'));
  if (codeHasError) runReasons.push(t('Code contains errors'));
  if (isWaitingToValidate) runReasons.push(t('Validation is in progress'));
  if (isDescribing) runReasons.push(t("Reading the code's inputs and outputs"));
  if (describeError) runReasons.push(describeError);
  if (hasInputErrors) runReasons.push(t('Inputs contain errors'));
  if (isOpeningSaved) runReasons.push(t('Opening the saved Logic Brick'));

  return {
    save: {
      isDisabled: saveReasons.length > 0,
      reasons: saveReasons,
    },
    delete: {
      isDisabled: deleteReasons.length > 0,
      reasons: deleteReasons,
    },
    suggestCode: {
      isDisabled: suggestCodeReasons.length > 0,
      reasons: suggestCodeReasons,
    },
    run: {
      isDisabled: runReasons.length > 0,
      reasons: runReasons,
    },
  };
}

/**
 * Whether the run shortcut starts a run. It does as the Run button would, and while a run is
 * going, when the button is Stop, it starts none: a second run would queue behind the first,
 * whose end would show Run again while the second still runs.
 */
export function shortcutRuns({
  runDisabled,
  isComputing,
}: {
  runDisabled: boolean;
  isComputing: boolean;
}): boolean {
  return !isComputing && !runDisabled;
}

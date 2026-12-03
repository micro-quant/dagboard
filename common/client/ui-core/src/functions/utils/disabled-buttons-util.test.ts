import { describe, expect, it } from 'vitest';

import {
  getButtonDisabledStates,
  shortcutRuns,
  type ButtonStatesParams,
} from './disabled-buttons-util.ts';

const SAVED: ButtonStatesParams['fnInfo'] = {
  type: 'private',
  org: 'acme',
  bucket: 'shared',
  name: 'prices',
};
const NEVER_SAVED: ButtonStatesParams['fnInfo'] = { ...SAVED, name: '' };

const states = (params: Partial<ButtonStatesParams> = {}) =>
  getButtonDisabledStates({
    codeHasError: false,
    isComputing: false,
    isFetching: false,
    isWaitingToValidate: false,
    fnInfo: SAVED,
    isCodeDirty: false,
    hasInputErrors: false,
    ...params,
  });

describe('the Run button', () => {
  it("runs code that isn't saved: a brick never saved, and one with changes", () => {
    expect(states().run).toEqual({ isDisabled: false, reasons: [] });
    expect(states({ fnInfo: NEVER_SAVED, isCodeDirty: true }).run).toEqual({
      isDisabled: false,
      reasons: [],
    });
    expect(states({ isCodeDirty: true }).run).toEqual({
      isDisabled: false,
      reasons: [],
    });
  });

  it("needs the brick saved, with no changes, where the backend can't run code that isn't saved", () => {
    expect(states({ canRunUnsaved: false }).run.isDisabled).toBe(false);
    expect(
      states({ canRunUnsaved: false, fnInfo: NEVER_SAVED, isCodeDirty: true })
        .run
    ).toEqual({
      isDisabled: true,
      reasons: ['Logic Brick has not been saved', 'Unsaved code changes'],
    });
    expect(states({ canRunUnsaved: false, isCodeDirty: true }).run).toEqual({
      isDisabled: true,
      reasons: ['Unsaved code changes'],
    });
  });

  it("waits for the code's check and its inputs and outputs, and says why the code can't run", () => {
    expect(
      states({
        isCodeDirty: true,
        codeHasError: true,
        isWaitingToValidate: true,
        isDescribing: true,
        describeError: 'the code has no handle() function',
        hasInputErrors: true,
      }).run
    ).toEqual({
      isDisabled: true,
      reasons: [
        'Code contains errors',
        'Validation is in progress',
        "Reading the code's inputs and outputs",
        'the code has no handle() function',
        'Inputs contain errors',
      ],
    });
  });

  it('waits while the page opens the brick a save moved it to, and the other buttons stay as they were', () => {
    const opening = states({ fnInfo: NEVER_SAVED, isOpeningSaved: true });
    expect(opening.run).toEqual({
      isDisabled: true,
      reasons: ['Opening the saved Logic Brick'],
    });
    const before = states({ fnInfo: NEVER_SAVED });
    expect(opening).toEqual({ ...before, run: opening.run });
  });

  it('is the only button that changes: Save and Delete stay as they were', () => {
    expect(states({ fnInfo: NEVER_SAVED, isCodeDirty: true })).toMatchObject({
      save: { isDisabled: false },
      delete: { isDisabled: true, reasons: ['Logic Brick has not been saved'] },
    });
  });
});

describe('a read-only brick', () => {
  it('saves, deletes and takes suggested code nowhere, and still runs', () => {
    const reasons = ['Logic Brick is read-only'];
    expect(states({ fnInfo: { ...SAVED, type: 'source' }, readOnly: true })).toEqual({
      save: { isDisabled: true, reasons },
      delete: { isDisabled: true, reasons },
      suggestCode: { isDisabled: true, reasons },
      run: { isDisabled: false, reasons: [] },
    });
  });
});

describe('the run shortcut', () => {
  it('runs when the Run button would', () => {
    expect(shortcutRuns({ runDisabled: states().run.isDisabled, isComputing: false })).toBe(true);
    expect(shortcutRuns({ runDisabled: states({ codeHasError: true }).run.isDisabled, isComputing: false })).toBe(false);
  });

  it('starts no second run while one is going, when the button is Stop', () => {
    const computing = states({ isComputing: true });
    // The Run button stays enabled during a run, as it is Stop then
    expect(computing.run.isDisabled).toBe(false);
    expect(shortcutRuns({ runDisabled: computing.run.isDisabled, isComputing: true })).toBe(false);
  });
});

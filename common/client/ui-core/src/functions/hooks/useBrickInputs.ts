import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type { FunctionInfoJson } from '@microquant/contracts/shared/faasd';
import { fromFunctionMetdata } from '@microquant/model/core/utils/converters/function-metadata-converter';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { variableError } from '@microquant/model/dashboards/utils/variable-error';

import {
  clearStaleFixtures,
  loadFixture,
} from '../input-fixture-cache/utils/input-fixture-db-api.ts';
import { keepInputValues, withFixtureValues } from '../utils/brick-inputs.ts';

type SetNamedValues = Dispatch<SetStateAction<NamedVariable[]>>;

/**
 * The inputs the brick page runs its code with, and each one's error, of the code's `metadata`,
 * which is read again only when it changes, and not on each edit of the code.
 */
export function useBrickInputs(metadata: FunctionInfoJson['metadata']) {
  const signature = useMemo(
    () => fromFunctionMetdata(metadata || {}),
    [metadata]
  );
  const [namedValues, setNamedValues] = useState(signature?.inputs);

  const initialInputErrors = useMemo(
    () =>
      namedValues.reduce<Record<string, string | null>>((acc, v) => {
        acc[v.name] = null;
        return acc;
      }, {}),
    [namedValues]
  );
  const [inputErrors, setInputErrors] = useState(initialInputErrors);

  const validateField = useCallback(
    (field: NamedVariable, raw: unknown) => variableError(field, raw),
    []
  );

  const onValidationChange = useCallback(
    (fieldName: string, error: string | undefined) => {
      setInputErrors((prev) =>
        prev[fieldName] === error
          ? prev
          : { ...prev, [fieldName]: error ?? null }
      );
    },
    []
  );

  // The errors of the inputs there are now, and not of those the code no longer has
  const hasInputErrors = useMemo(
    () => namedValues.some(({ name }) => inputErrors[name] != null),
    [inputErrors, namedValues]
  );

  return {
    /** The code's inputs and outputs, as its metadata declares them */
    signature,
    namedValues,
    setNamedValues,
    inputErrors,
    setInputErrors,
    validateField,
    onValidationChange,
    hasInputErrors,
  };
}

/** As the code's `inputs` change, each input keeps its value while its name and type stay. */
export function useKeptInputValues(
  inputs: NamedVariable[],
  setNamedValues: SetNamedValues
) {
  useEffect(() => {
    setNamedValues((current) => keepInputValues(inputs, current));
  }, [inputs]);
}

/**
 * Fills the code's `inputs` from the fixture `loadDataHash` names, saved for the brick, once it's
 * read. The fixtures no longer kept are cleared first.
 */
export function useFixtureInputs(
  functionId: string,
  loadDataHash: string | undefined,
  inputs: NamedVariable[] | undefined,
  setNamedValues: SetNamedValues
) {
  useEffect(() => {
    // The browser's storage may refuse these, as when it's full or blocked: the page then keeps
    // the brick's own inputs
    clearStaleFixtures().catch(() => undefined);

    if (!loadDataHash) return;

    loadFixture(functionId, loadDataHash)
      .then((loaded) => {
        if (!loaded) return;
        setNamedValues(withFixtureValues(inputs ?? [], loaded));
      })
      .catch(() => undefined);
  }, [functionId, loadDataHash, inputs]);
}

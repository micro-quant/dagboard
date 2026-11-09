import { useMemo } from 'react';
import type { FunctionNode } from '@microquant/model/dashboards/types/DashboardWrapper';

import { useBackend } from '../../../../../core/backend/BackendProvider.tsx';
import { useScope } from '../../../../../core/tenant/TenantProvider.tsx';
import useAllFunctions from '../../../../hooks/useAllFunctions.ts';
import useRunOnlyBricks from '../../../../hooks/useRunOnlyBricks.ts';
import { bricksFor } from '../../function/Selection.tsx';
import { replaceOptions, type ReplaceOptions } from '../replace-options.ts';

/**
 * The bricks the picker offers in `node`'s place, from the dagboard's bucket `bucket`: undefined
 * until the bricks are read, and the run-only bricks, where the edition has them.
 */
export function useReplaceOptions(
  node: FunctionNode,
  bucket: string | undefined
): {
  options: ReplaceOptions | undefined;
  isLoading: boolean;
  /** Whether the backend has sources side by side. */
  sideBySide: boolean;
} {
  const scope = useScope();
  const { workspaceSources } = useBackend();
  const { data: everyFunction, isLoading } = useAllFunctions();
  // The run-only bricks, where the edition has them: none if they can't be read
  const runOnly = useRunOnlyBricks();
  const options = useMemo(
    () =>
      everyFunction &&
      !runOnly.isPending &&
      replaceOptions(
        node,
        bricksFor(
          everyFunction.items,
          scope,
          workspaceSources === undefined ? undefined : bucket
        ),
        scope,
        runOnly.slot === undefined
          ? undefined
          : { slot: runOnly.slot, items: runOnly.items ?? {} }
      ),
    [
      everyFunction,
      runOnly.slot,
      runOnly.isPending,
      runOnly.items,
      node,
      scope,
      workspaceSources,
      bucket,
    ]
  );
  return {
    options: options || undefined,
    isLoading,
    sideBySide: workspaceSources !== undefined,
  };
}

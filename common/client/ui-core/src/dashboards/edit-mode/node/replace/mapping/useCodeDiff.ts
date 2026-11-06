// The two bricks' code that View changes compares, line by line, read only once it's shown.
import { useQuery } from '@tanstack/react-query';

import { useBackend } from '../../../../../core/backend/BackendProvider.tsx';
import { useShellSlotsIfAny } from '../../../../../core/layouts/main-layout/ShellSlots.tsx';
import { useScope } from '../../../../../core/tenant/TenantProvider.tsx';
import { functionInfoQueryOptions } from '../../../../../functions/hooks/useFunctionInfo.ts';
import { lineDiff } from '../line-diff.ts';

/** What View changes shows. */
export type CodeDiff =
  | { kind: 'loading' }
  | { kind: 'diff'; diff: string }
  /** Both bricks have code, but too much of it to compare. */
  | { kind: 'too-long' }
  /** One of the bricks is run-only, which comes with no code: `note` says so, in the edition's words. */
  | { kind: 'run-only'; note: string }
  /** One of the bricks' code can't be read. */
  | { kind: 'unavailable' };

/** The diff from the brick `from`'s code to `to`'s, once `shown`. */
export function useCodeDiff(from: string, to: string, shown: boolean): CodeDiff {
  const scope = useScope();
  const { functionCatalog } = useBackend();
  const { runOnlyBricks } = useShellSlotsIfAny();
  // A run-only brick comes with no code
  const runOnly =
    runOnlyBricks === undefined
      ? undefined
      : [from, to].find((id) => runOnlyBricks.isRunOnly(id, scope));
  const before = useQuery({
    ...functionInfoQueryOptions(functionCatalog, from),
    enabled: shown,
  });
  const after = useQuery({
    ...functionInfoQueryOptions(functionCatalog, to),
    enabled: shown,
  });
  if (before.isLoading || after.isLoading) return { kind: 'loading' };
  if (before.data?.code && after.data?.code) {
    const diff = lineDiff(before.data.code, after.data.code);
    return diff === undefined ? { kind: 'too-long' } : { kind: 'diff', diff };
  }
  if (runOnly !== undefined) {
    return { kind: 'run-only', note: runOnlyBricks!.noChanges(runOnly, scope) };
  }
  return { kind: 'unavailable' };
}

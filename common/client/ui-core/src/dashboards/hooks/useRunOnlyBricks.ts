// The edition's run-only bricks, which the function list leaves out: Replace brick… offers them,
// and the check of a dagboard's bricks reads their metadata, so that a node of one isn't taken for
// a brick that no longer exists.
import type { FunctionsMetadataJson } from '@microquant/contracts/shared/faasd';
import { useQuery } from '@tanstack/react-query';

import {
  useShellSlotsIfAny,
  type RunOnlyBricks,
} from '../../core/layouts/main-layout/ShellSlots.tsx';

// None, the same each time, so that what reads them doesn't run again for nothing
const NONE: NonNullable<FunctionsMetadataJson['items']> = {};

/**
 * The edition's `runOnlyBricks` slot, if any, and the bricks it lists, read once `wanted`:
 * undefined without the slot, none if they can't be read. `isPending` holds while they're read.
 */
export default function useRunOnlyBricks(wanted = true): {
  slot: RunOnlyBricks | undefined;
  items: FunctionsMetadataJson['items'] | undefined;
  isPending: boolean;
} {
  const { runOnlyBricks } = useShellSlotsIfAny();
  const enabled = runOnlyBricks !== undefined && wanted;
  const query = useQuery({
    queryKey: ['run-only-bricks'],
    queryFn: () => runOnlyBricks!.list(),
    enabled,
  });
  return runOnlyBricks === undefined
    ? { slot: undefined, items: undefined, isPending: false }
    : {
        slot: runOnlyBricks,
        items: query.data?.items ?? NONE,
        isPending: enabled && query.isPending,
      };
}

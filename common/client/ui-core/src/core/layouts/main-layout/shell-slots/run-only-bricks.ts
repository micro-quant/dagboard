// What Replace brick… is given of the bricks that the user may run but not read: which they are,
// and what it says where one has no code to copy or compare.
import type { FunctionsMetadataJson } from '@microquant/contracts/shared/faasd';

import type { Scope } from '../../../tenant/scope.ts';

/**
 * Bricks that the edition's backend lets the user run without giving their code, and how
 * Replace brick… tells them from the bricks the user may read.
 */
export interface RunOnlyBricks {
  /**
   * The run-only bricks the user may use, by function id, with their metadata and none of their
   * code. Replace brick… reads them when it opens, and offers none of them where they can't be read.
   */
  list(): Promise<FunctionsMetadataJson>;
  /**
   * Whether the brick `id` is run-only. The picker offers a run-only brick only where `list` has
   * it, and never as the user's own copy.
   */
  isRunOnly(id: string, scope: Scope): boolean;
  /**
   * The line under the picker's Your own copy, where the node's brick `id` is run-only: why
   * there's no copy of it to make.
   */
  noCopy(id: string, scope: Scope): string;
  /** What View changes says in place of the diff, where `id`, one of its two bricks, is run-only. */
  noChanges(id: string, scope: Scope): string;
}

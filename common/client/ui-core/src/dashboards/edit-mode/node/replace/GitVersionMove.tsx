// Moving a dagboard's git bricks to another version of their library, from Replace
// brick…: one node, from Other versions, or every brick of the library in the dagboard. Before
// anything runs, the user reviews what the version changes, file by file, with its commits, the
// API check of each brick, by the metadata the repo keeps, and what a scan finds in its code,
// and trusts it. A version the dagboard's bricks use already was trusted, so
// aligning on it needs no review. Then each node whose API the version breaks goes through the
// mapping step, as the next major's do and as a minor tag that changes an API is flagged to, and
// the others move as they are. A brick the version doesn't have stays where it is. From the user's
// own change, the review is of what the version changes from the change's base, and shows
// the change, which the version leaves out: nothing merges it, so the user makes it again by hand.
// Nodes at several versions, which the move aligns, are reviewed from each version in turn,
// and a brick's nodes whose slots differ between their versions are checked and mapped apart.
//
// The move's plan, its state and its steps' views are in `move/`, beside it.
import type { ReactNode } from 'react';
import { Text } from '@mantine/core';
import type { FunctionNode } from '@microquant/model/dashboards/types/DashboardWrapper';
import type {
  SlotMapping,
  Wiring,
} from '@microquant/model/dashboards/utils/slot-mapping';

import { MoveStatus } from './move/MoveStatus.tsx';
import {
  apiText,
  type Replacement,
  type VersionMove,
} from './move/move-plan.ts';
import { useVersionMove } from './move/useVersionMove.ts';
import { VersionReview } from './move/VersionReview.tsx';

export {
  apiText,
  planMove,
  type Planned,
  type VersionMove,
} from './move/move-plan.ts';

/** The mapping step for a brick whose API the version breaks, for its nodes. */
type RenderMapper = (props: {
  nodeIds: number[];
  next: FunctionNode;
  /** Why it maps, such as the flag on a minor tag that changes the API. */
  note?: ReactNode;
  /** With the nodes it maps, when the user chose others too. Default: `nodeIds`. */
  onMapped: (mapping: SlotMapping, nodeIds?: number[]) => void;
  onCancel: () => void;
}) => ReactNode;

interface GitVersionMoveProps {
  move: VersionMove;
  /** The dagboard as it was when Replace brick… opened. */
  wiring: Wiring;
  renderMapper: RenderMapper;
  onReplace: (replacements: Replacement[]) => void;
  onBack: () => void;
  onCancel: () => void;
}

export function GitVersionMove({
  move,
  wiring,
  renderMapper,
  onReplace,
  onBack,
  onCancel,
}: GitVersionMoveProps) {
  const { step, trusting, froms, read, trust, review, next } = useVersionMove(
    move,
    wiring,
    onReplace
  );

  if (step.step === 'review') {
    const { reviews, at } = step;
    return (
      <VersionReview
        move={move}
        wiring={wiring}
        froms={froms}
        reviews={reviews}
        at={at}
        trusting={trusting}
        failed={step.failed}
        onTrust={() => void trust(reviews)}
        onNext={() => review(reviews, at + 1)}
        onCancel={onCancel}
      />
    );
  }

  if (step.step === 'mapping') {
    const brick = step.planned[step.at]!;
    return renderMapper({
      nodeIds: brick.nodeIds,
      next: brick.change!.next,
      note: (
        <Text
          size="sm"
          c={brick.flagged ? 'red' : undefined}
          data-testid="version-api"
        >
          {apiText(brick, move)}
        </Text>
      ),
      onMapped: (mapping, nodeIds = brick.nodeIds) =>
        next(step.planned, step.at + 1, [
          ...step.mapped,
          { nodeIds, node: brick.change!.next, mapping },
        ]),
      onCancel,
    });
  }

  return (
    <MoveStatus
      step={step}
      move={move}
      onBack={onBack}
      onCancel={onCancel}
      onRetry={() => void read()}
    />
  );
}

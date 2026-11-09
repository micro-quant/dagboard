// Replace brick…: the user picks the brick to put in a function node's place (BrickPicker),
// then says where each of the node's inputs and outputs goes on it (SlotMapper), and replaces
// it. The out-of-sync fix opens the second step alone, on the brick's new slots. A git
// library's brick's other versions are its library's, which it moves to after a review
// (MoveFlow), alone or with the library's other bricks.
// It renders in a modal, outside the dagboard's store, so it's given the dagboard as it was when
// it opened, and replaces through `onReplace`.
import { useState } from 'react';
import type { FunctionNode } from '@microquant/model/dashboards/types/DashboardWrapper';
import type { Wiring } from '@microquant/model/dashboards/utils/slot-mapping';

import { BrickPicker } from './picker/BrickPicker.tsx';
import type { VersionMove } from './GitVersionMove.tsx';
import { MoveFlow } from './MoveFlow.tsx';
import { SlotMapper, type OnReplace } from './mapping/SlotMapper.tsx';

export { LibraryVersionsDialog } from './LibraryVersionsDialog.tsx';

export interface ReplaceBrickDialogProps {
  nodeId: number;
  /** The dagboard as it was when the dialog opened. */
  wiring: Wiring;
  /** The dagboard's bucket: where the backend has sources side by side, it offers its source's bricks and the libraries' only. */
  bucket?: string;
  /** For the out-of-sync fix: the node's brick with its new slots, which the dialog maps onto with no picker. */
  synced?: FunctionNode;
  onReplace: OnReplace;
  onCancel: () => void;
}

export function ReplaceBrickDialog({
  nodeId,
  wiring,
  bucket,
  synced,
  onReplace,
  onCancel,
}: ReplaceBrickDialogProps) {
  const node = wiring.nodesById[nodeId] as FunctionNode;
  const [next, setNext] = useState<FunctionNode | undefined>(synced);
  const [move, setMove] = useState<VersionMove>();
  if (move !== undefined) {
    return (
      <MoveFlow
        move={move}
        wiring={wiring}
        onReplace={onReplace}
        onBack={() => setMove(undefined)}
        onCancel={onCancel}
      />
    );
  }
  if (next === undefined) {
    return (
      <BrickPicker
        node={node}
        nodeId={nodeId}
        wiring={wiring}
        bucket={bucket}
        onPick={setNext}
        onMove={setMove}
        onCancel={onCancel}
      />
    );
  }
  return (
    <SlotMapper
      nodeId={nodeId}
      wiring={wiring}
      next={next}
      synced={synced !== undefined}
      onBack={synced === undefined ? () => setNext(undefined) : undefined}
      onReplace={onReplace}
      onCancel={onCancel}
    />
  );
}

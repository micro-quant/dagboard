import type { Wiring } from '@microquant/model/dashboards/utils/slot-mapping';

import { GitVersionMove, type VersionMove } from './GitVersionMove.tsx';
import { SlotMapper, type OnReplace } from './mapping/SlotMapper.tsx';

interface MoveFlowProps {
  move: VersionMove;
  wiring: Wiring;
  onReplace: OnReplace;
  /** Once the move made its replaces, each through `onReplace`. */
  onMoved?: () => void;
  onBack: () => void;
  onCancel: () => void;
}

/** A move of a git library's nodes to a version: its review, and the mapping step of each brick whose API it breaks. */
export function MoveFlow({
  move,
  wiring,
  onReplace,
  onMoved,
  onBack,
  onCancel,
}: MoveFlowProps) {
  return (
    <GitVersionMove
      move={move}
      wiring={wiring}
      renderMapper={({
        nodeIds,
        next: version,
        note,
        onMapped,
        onCancel: cancel,
      }) => (
        <SlotMapper
          nodeId={nodeIds[0]!}
          wiring={wiring}
          next={version}
          synced={false}
          {...(move.nodes.length > 1 && { nodeIds })}
          note={note}
          onReplace={(ids, _next, mapping) => onMapped(mapping, ids)}
          onCancel={cancel}
        />
      )}
      onReplace={(replacements) => {
        replacements.forEach((r) => onReplace(r.nodeIds, r.node, r.mapping));
        onMoved?.();
      }}
      onBack={onBack}
      onCancel={onCancel}
    />
  );
}

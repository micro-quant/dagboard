import { useState } from 'react';

import { useDagboardContext } from '../../../providers/DagboardProvider/DagboardProvider.tsx';

/**
 * Reads a node's outputs that its run didn't return: from the computation that ran it, or by
 * running it again with them added. It says while it reads, and whether they're still missing.
 */
export function useReadOutputs(nodeId: number) {
  // ** global state ** //
  const readNodes = useDagboardContext((s) => s.readNodes);

  // ** local state ** //
  const [reading, setReading] = useState(false);
  const [stillMissing, setStillMissing] = useState(false);

  // ** handlers ** //
  const read = async () => {
    setReading(true);
    try {
      const { resultsByNodeId } = await readNodes([nodeId]);
      setStillMissing(!resultsByNodeId[nodeId]?.values.length);
    } finally {
      setReading(false);
    }
  };

  return { reading, stillMissing, read };
}

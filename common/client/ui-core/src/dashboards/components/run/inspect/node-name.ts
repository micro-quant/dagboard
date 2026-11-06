import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';

import { brickNameOf } from '../../../../functions/utils/fn-utils.ts';

/**
 * A node's name, as its box shows it: its brick's, without the namespace or module its function id
 * has, or its widget's label. It titles the panel and names its downloads.
 */
export function nodeName(node: NodeType | undefined, nodeId: number): string {
  if (node === undefined) {
    return `${nodeId}`;
  }
  return node.type === 'function'
    ? brickNameOf(node.functionId).name
    : node.label;
}

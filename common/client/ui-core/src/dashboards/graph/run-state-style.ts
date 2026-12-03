// A graph box's border for its node's state in the last run.
import type { NodeRunState } from '../providers/DagboardProvider/utils/runProgress.ts';

/**
 * A box's border for its state in the last run: done teal, running amber, queued dashed, as
 * dagboard.ai's canvas draws them, failed red and cancelled dashed amber. Before any run, the
 * page's border.
 */
export function runStateBorder(state: NodeRunState | undefined): string {
  switch (state) {
    case 'done':
      return '1px solid var(--mantine-primary-color-3)';
    case 'running':
      return '1.5px solid var(--mantine-color-orange-5)';
    case 'queued':
      return '1px dashed var(--mantine-color-gray-5)';
    case 'failed':
      return '1.5px solid var(--mantine-color-red-5)';
    case 'cancelled':
      return '1px dashed var(--mantine-color-orange-5)';
    case undefined:
      return '1px solid var(--mantine-color-default-border)';
  }
}

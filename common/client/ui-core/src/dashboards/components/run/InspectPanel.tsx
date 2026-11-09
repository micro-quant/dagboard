import { memo } from 'react';
import { Drawer } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

import { useDagboardContext } from '../../providers/DagboardProvider/DagboardProvider.tsx';
import { InspectedTitle } from './inspect/InspectedTitle.tsx';
import { NodeDetails } from './inspect/NodeDetails.tsx';
import { NonModal } from './inspect/NonModal.tsx';
import { WireDetails } from './inspect/WireDetails.tsx';

export { describeNodeState } from './inspect/run-text.ts';

/** The panel's width, at most the window's, which the graph's Show in graph fits the view beside */
export const INSPECT_PANEL_WIDTH = 620;

/**
 * The run details of the graph's box or wire last clicked, in a drawer at the right until
 * the right sidebar, over neither the graph nor the dagboard, so another click shows
 * another's: a box's state and time, its error and logs, then its outputs and its inputs; a wire's
 * value, its source's output, an edge a tab. Big tables show a page at a time, long text and long
 * lists are cut short, and each value downloads in full. It changes nothing, beside the runtime graph and the
 * editor alike, except that a wire's has a Delete in the graph editor, unlocked, which works by
 * touch too. A line at its top and one under each section's title say what they show, from
 * which run, and a left border sets it apart from the page, in dark mode too. Screen readers have
 * it as a non-modal dialog named by its title, with a heading for each section.
 *
 * Its title, a box's details and a wire's are in `inspect/`, beside it.
 */
function InspectPanel() {
  // ** global state ** //
  const inspected = useDagboardContext((s) => s.inspected);
  const inspect = useDagboardContext((s) => s.inspect);

  return (
    <Drawer
      opened={inspected !== null}
      onClose={() => inspect(null)}
      position="right"
      size={INSPECT_PANEL_WIDTH}
      withOverlay={false}
      lockScroll={false}
      trapFocus={false}
      closeButtonProps={{ 'aria-label': t('Close') }}
      styles={{
        content: {
          borderLeft: '1px solid var(--mantine-color-default-border)',
        },
      }}
      title={inspected && <InspectedTitle inspected={inspected} />}
      data-tour="dagboard-inspect-panel"
    >
      <NonModal />
      {inspected &&
        ('nodeId' in inspected ? (
          // keyed, so that another box's values open at their first page
          <NodeDetails key={inspected.nodeId} nodeId={inspected.nodeId} />
        ) : (
          <WireDetails
            key={`${inspected.sourceNodeId}-${inspected.targetNodeId}`}
            inspected={inspected}
          />
        ))}
    </Drawer>
  );
}

export default memo(InspectPanel);

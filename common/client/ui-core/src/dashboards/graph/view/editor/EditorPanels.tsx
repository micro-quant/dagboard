import { Group } from '@mantine/core';

import RunIndicator from '../../../components/run/RunIndicator.tsx';
import { GraphExpandButton } from '../../GraphExpand.tsx';
import { GraphKindLegend } from '../../GraphLegend.tsx';
import { Panel } from '../GraphView.tsx';

/**
 * What sits over the graph editor's view: the run status, where the toolbar doesn't show it, the
 * boxes' colours, as over the read-only graph, whose Box colors shows them again once hidden, and
 * the split's control, where the window has room for the split
 */
export default function EditorPanels({
  isToolbarShown,
  expandable,
  link,
}: {
  isToolbarShown: boolean;
  expandable: boolean;
  /** Whether the graph has a Link Brick, whose colour the legend then shows */
  link: boolean;
}) {
  return (
    <>
      {!isToolbarShown && (
        <Panel position="top-left">
          <RunIndicator standalone />
        </Panel>
      )}
      <Panel position="top-right">
        <Group gap="xs" wrap="nowrap" align="flex-start">
          <GraphKindLegend link={link} />
          {expandable && <GraphExpandButton />}
        </Group>
      </Panel>
    </>
  );
}

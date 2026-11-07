import RunIndicator from '../../../components/run/RunIndicator.tsx';
import { GraphExpandButton } from '../../GraphExpand.tsx';
import { Panel } from '../GraphView.tsx';

/**
 * What sits over the graph editor's view: the run status, where the toolbar doesn't show it, and
 * the split's control, where the window has room for the split
 */
export default function EditorPanels({
  isToolbarShown,
  expandable,
}: {
  isToolbarShown: boolean;
  expandable: boolean;
}) {
  return (
    <>
      {!isToolbarShown && (
        <Panel position="top-left">
          <RunIndicator standalone />
        </Panel>
      )}
      {expandable && (
        <Panel position="top-right">
          <GraphExpandButton />
        </Panel>
      )}
    </>
  );
}

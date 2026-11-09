import { useEffect } from 'react';
import { Box, Group } from '@mantine/core';

import InspectPanel from '../../components/run/InspectPanel.tsx';
import RunIndicator from '../../components/run/RunIndicator.tsx';
import { GraphExpandButton } from '../GraphExpand.tsx';
import GraphLegend, { GraphKindLegend } from '../GraphLegend.tsx';
import { boxKindOf } from '../box-kind.ts';
import GraphView, { Panel } from './GraphView.tsx';
import { renderRuntimeBox } from './runtime/box-render.tsx';
import { runtimeControls } from './runtime/runtime-controls.ts';
import { useLinkedScroll } from './runtime/useLinkedScroll.ts';
import { useRuntimeHandlers } from './runtime/useRuntimeHandlers.ts';
import { useRuntimeModel } from './runtime/useRuntimeModel.ts';
import { useRuntimeSources } from './runtime/useRuntimeSources.ts';
import { useShownFit } from './runtime/useShownFit.ts';

/**
 * The read-only graph on our own view, DashboardGraph's `readOnly`: the boxes,
 * laid out by `runtimePositions`, with their wires and run states, legend, run details, linked
 * selection and Show in graph, and the view's pan, zoom, fit, minimap and keys.
 *
 * Its parts are in `runtime/` beside it: what it reads from outside (`useRuntimeSources`), its own
 * state with the boxes and wires it draws (`useRuntimeModel`), linked selection's scroll
 * (`useLinkedScroll`), Show in graph's fit (`useShownFit`), its handlers (`useRuntimeHandlers`),
 * and its boxes and controls.
 */
export default function RuntimeGraph({
  compact = false,
  band = false,
}: {
  readOnly?: boolean;
  compact?: boolean;
  band?: boolean;
}) {
  // Anew for each view, so it fits the graph again: the boxes change size
  return (
    <RuntimeGraphContent
      key={compact ? 'compact' : 'slots'}
      compact={compact}
      band={band}
    />
  );
}

function RuntimeGraphContent({
  compact,
  band,
}: {
  compact: boolean;
  band: boolean;
}) {
  const sources = useRuntimeSources(band);
  const model = useRuntimeModel(sources, compact);
  const { readNodes, request, theme, colorScheme, minimap, expandable } =
    sources;
  const { pane, view, boxes, byId, wires, viewBoxes } = model;

  // The graph shows every node, so it reads those the view's computes left out
  useEffect(() => {
    readNodes();
  }, [readNodes]);
  useLinkedScroll({ ...sources, ...model });
  useShownFit({ ...sources, ...model });
  const handlers = useRuntimeHandlers({ ...sources, ...model });

  return (
    <Box
      h="100%"
      w="100%"
      display="flex"
      style={{ flexDirection: 'column' }}
      onContextMenu={sources.openDashboardContextMenu()}
      data-tour="dagboard-graph"
      data-graph-view="own"
    >
      {/* Over the graph, so that it covers no box */}
      <GraphLegend compact={compact} />
      <Box ref={pane} pos="relative" miw={0} mih={0} style={{ flex: '1 1 0' }}>
        <GraphView
          ref={view}
          boxes={viewBoxes}
          wires={wires}
          renderBox={renderRuntimeBox(byId)}
          // A box or a wire shows its run details, and in the split a box selects its
          // panel too. A click ends Show in graph's selection.
          onBoxClick={handlers.onBoxClick}
          onWireClick={handlers.onWireClick}
          onPaneClick={handlers.onPaneClick}
          // A move of the user's, not the view's own, ends Show in graph's fitting
          onMoveStart={handlers.onMoveStart}
          onResize={model.setPaneSize}
          // Show in graph fits its own boxes as the pane resizes
          refitOnResize={!request || !!request.ended}
          lineColor={
            (colorScheme == 'dark' && theme.colors.gray[9]) ||
            theme.colors.gray[1]
          }
          minimap={minimap}
          controls={runtimeControls({
            compact,
            kindsShown: sources.kindsShown,
            setKindsShown: sources.setKindsShown,
          })}
        >
          {!sources.isToolbarShown && (
            <Panel position="top-left">
              <RunIndicator standalone />
            </Panel>
          )}
          {/* The compact graph's colours, then the split's control */}
          {(compact || expandable) && (
            <Panel position="top-right">
              <Group gap="xs" wrap="nowrap" align="flex-start">
                {compact && (
                  <GraphKindLegend
                    link={boxes.some((box) => boxKindOf(box.data) === 'link')}
                  />
                )}
                {expandable && <GraphExpandButton />}
              </Group>
            </Panel>
          )}
        </GraphView>
      </Box>
      {/* The band has the dagboard below it, whose panel this is */}
      {!band && <InspectPanel />}
    </Box>
  );
}

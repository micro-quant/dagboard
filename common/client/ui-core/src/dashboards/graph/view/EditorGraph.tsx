import { Box } from '@mantine/core';

import InspectPanel from '../../components/run/InspectPanel.tsx';
import CanvasAdd from '../../edit-mode/CanvasAdd.tsx';
import GraphAddAtPointer from '../GraphAdd.tsx';
import { boxKindOf } from '../box-kind.ts';
import GraphLegend from '../GraphLegend.tsx';
import { renderEditorBox } from './editor/box-render.tsx';
import { editorControls } from './editor/editor-controls.ts';
import EditorPanels from './editor/EditorPanels.tsx';
import { useEditorEffects } from './editor/useEditorEffects.ts';
import { useEditorHandlers } from './editor/useEditorHandlers.ts';
import { useEditorModel } from './editor/useEditorModel.ts';
import { useEditorSources } from './editor/useEditorSources.ts';
import { useLinkedScroll } from './editor/useLinkedScroll.ts';
import { useShownFit } from './editor/useShownFit.ts';
import GraphView from './GraphView.tsx';

/**
 * The graph editor on our own view, DashboardGraph without `readOnly`: each
 * box where the user put it, as the browser keeps it, which a drag moves, snapped to the lines. A
 * drag from a slot's handle to another's connects them, if they match and make no cycle, while the
 * slots it can end at show green. A click selects a wire, which Delete or Backspace deletes, as
 * does the run details' Delete, by touch too, or the keys on the wire the focus is on, and a
 * double-click on the empty graph opens the + menu there. It has the run details, linked
 * selection, Show in graph, the minimap, and Reset layout and a lock in the
 * zoom bar's ⋯ menu. Its boxes and legend are the read-only graph's full view's.
 *
 * Its parts are in `editor/` beside it: what it reads from outside (`useEditorSources`), its own
 * state with the boxes and wires it draws (`useEditorModel`, from `editor-boxes.ts`), what it does
 * while it shows (`useEditorEffects`), linked selection's scroll (`useLinkedScroll`), Show in
 * graph's fit (`useShownFit`), its handlers (`useEditorHandlers`, from `editor-edits.ts`), and its
 * boxes, controls and panels.
 */
export default function EditorGraph({ band = false }: { band?: boolean }) {
  const sources = useEditorSources(band);
  const model = useEditorModel(sources);
  const { view, pane, locked, byId, boxes, wires, ready } = model;
  useEditorEffects({ ...sources, ...model });
  useLinkedScroll({ ...sources, ...model });
  useShownFit({ ...sources, ...model });
  const handlers = useEditorHandlers({ ...sources, ...model });
  const { request, minimap } = sources;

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
      {/* The read-only graph's legend, over the graph, as its boxes are the same */}
      <GraphLegend editing />
      <Box ref={pane} pos="relative" miw={0} mih={0} style={{ flex: '1 1 0' }}>
        <GraphView
          ref={view}
          boxes={boxes}
          wires={wires}
          boxRole="group"
          renderBox={renderEditorBox(byId, locked)}
          onMeasure={model.setMeasures}
          ready={ready}
          onBoxMove={locked ? undefined : handlers.onBoxMove}
          onConnect={locked ? undefined : handlers.onConnect}
          onConnectStart={handlers.onConnectStart}
          onConnectEnd={handlers.onConnectEnd}
          onWireDelete={locked ? undefined : handlers.onWireDelete}
          onPaneDoubleClick={handlers.onPaneDoubleClick}
          onBoxClick={handlers.onBoxClick}
          onWireClick={handlers.onWireClick}
          onPaneClick={handlers.onPaneClick}
          onMoveStart={handlers.onMoveStart}
          onResize={model.setPaneSize}
          // Show in graph fits its own boxes as the pane resizes
          refitOnResize={!request || !!request.ended}
          lineColor={sources.lineColor}
          minimap={minimap}
          controls={editorControls(model)}
        >
          <EditorPanels
            isToolbarShown={sources.isToolbarShown}
            expandable={sources.expandable}
            link={boxes.some((box) => boxKindOf(box.data) === 'link')}
          />
        </GraphView>
        <GraphAddAtPointer at={model.pointer} onClose={handlers.onAddClose} />
        {/* The page's +, here while the graph shows without the dagboard */}
        <CanvasAdd on="graph" aboveMinimap={minimap && sources.minimapShown} />
      </Box>
      {/* The band has the dagboard below it, whose panel this is */}
      {!band && <InspectPanel />}
    </Box>
  );
}

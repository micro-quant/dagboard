import { t } from '@microquant/model/core/i18n/locale';
import { ScrollArea, type ScrollAreaAutosizeProps } from '@mantine/core';
import { modals } from '@mantine/modals';
import { gitReference } from '@microquant/contracts/sources';
import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';

import { useBackend } from '../../../core/backend/BackendProvider.tsx';

import { useDagboardContext } from '../../providers/DagboardProvider/DagboardProvider.tsx';
import { BRICK_NAMES } from '../../utils/brick-names.ts';
import { placeOnGraph, type WidgetPlacement } from '../placement.ts';
import { keepFocusAfterRemoving } from '../removal-focus.ts';
import { useLastingFocusChecks } from '../../../core/utils/menu-focus.ts';
import { useEditGitBrickModal } from './edit-git-brick/useEditGitBrickModal.tsx';
import { EditorDraft, NodeEditor } from './Editor.tsx';
import { useReplaceBrickModal } from './replace/useReplaceBrickModal.tsx';

/**
 * The editor's scroll area, whose content takes the dialog's width rather than its widest row's
 * (an autosized one's is at least its min-content), so its rows wrap and shrink inside the dialog
 * on a phone rather than scrolling sideways.
 */
function EditorScrollArea(props: ScrollAreaAutosizeProps) {
  return (
    <ScrollArea.Autosize
      {...props}
      // Above Mantine's own rule for an autosized area's content
      styles={{ content: { '&&&': { minWidth: 0 } } }}
    />
  );
}

export const useEditorModal = () => {
  // ** global state ** //
  const addEdge = useDagboardContext((s) => s.addEdge);
  const removeEdge = useDagboardContext((s) => s.removeEdge);
  const createNewNode = useDagboardContext((s) => s.createNewNode);
  const updateNode = useDagboardContext((s) => s.updateNode);
  const removeNode = useDagboardContext((s) => s.removeNode);
  const keepFocus = useLastingFocusChecks();
  const updateAlias = useDagboardContext((s) => s.updateAlias);
  const nodesById = useDagboardContext((s) => s.nodesById);
  const edgesActual = useDagboardContext((s) => s.edges);
  const nodeAliases = useDagboardContext((s) => s.nodeAliases);
  const readNodes = useDagboardContext((s) => s.readNodes);
  const dashboardId = useDagboardContext((s) => s.dashboard.id);
  const bucket = useDagboardContext((s) => s.dashboard.bucket);
  const openReplaceBrick = useReplaceBrickModal();
  const openEditGitBrick = useEditGitBrickModal();
  const { workspaceSources } = useBackend();

  // ** local state ** //

  // ** local vars ** //

  // ** handlers ** //
  // A new node goes where the + that added it was
  const openEditor = async (
    selectedNode: NodeType,
    nodeId?: number,
    placement?: WidgetPlacement
  ) => {
    // The widget's pencil or ⋯, which the dialog gives the focus back to
    const opener = document.activeElement;
    // a compute may have left the node's inputs out of its answer
    const { valuesByNodeId } = await readNodes(
      nodeId === undefined ? [] : [nodeId]
    );
    const draft = new EditorDraft();
    modals.open({
      // The title is the text alone, which names the dialog, and the dialog's own Close sits beside
      // it, not in its heading
      title: t('Edit {brick}', { brick: BRICK_NAMES[selectedNode.type] }),
      size: 'xl',
      scrollAreaComponent: EditorScrollArea,
      // Neither closes it, so it never drops its edits: Escape closes only a list, menu or popover
      // open in it, and the picker under it stays shut on that Escape
      closeOnClickOutside: false,
      closeOnEscape: false,
      children: (
        <NodeEditor
          draft={draft}
          nodeToEdit={{ node: selectedNode, nodeId }}
          nodeAliases={nodeAliases}
          nodesById={nodesById}
          bucket={bucket}
          edgesActual={edgesActual}
          nodeInputValues={valuesByNodeId[nodeId || -1]?.values || []}
          onApply={(
            nodeId,
            nodeToEdit,
            edgeActions,
            aliasBySlotKeyOverrides
          ) => {
            let nodeIdForModify = nodeId;
            if (nodeIdForModify != -1) {
              updateNode(nodeId, nodeToEdit);
            } else {
              nodeIdForModify = createNewNode(nodeToEdit, placement);
              placeOnGraph(
                dashboardId,
                nodeIdForModify,
                placement && 'graph' in placement ? placement.graph : null
              );
            }
            edgeActions.forEach(({ action, edge }) => {
              if (action === 'add') {
                addEdge({ ...edge, targetNodeId: nodeIdForModify });
              } else {
                removeEdge({
                  ...edge,
                  targetNodeId: nodeIdForModify,
                });
              }
            });
            Object.entries(aliasBySlotKeyOverrides).forEach(
              ([slotKey, alias]) => {
                updateAlias(alias, nodeIdForModify, slotKey);
              }
            );
            modals.closeAll();
          }}
          onRemove={(nodeId) => {
            // They go with the widget, so the focus moves on to the next widget's control
            keepFocus(() => keepFocusAfterRemoving(opener));
            removeNode(nodeId);
            modals.closeAll();
          }}
          reOpenEditor={(node, id) => openEditor(node, id, placement)}
          onReplace={
            nodeId !== undefined &&
            nodeId !== -1 &&
            selectedNode.type === 'function'
              ? (synced) => {
                  modals.closeAll();
                  openReplaceBrick(nodeId, synced);
                }
              : undefined
          }
          onEditGitBrick={
            workspaceSources !== undefined &&
            nodeId !== undefined &&
            nodeId !== -1 &&
            selectedNode.type === 'function' &&
            gitReference(selectedNode.functionId) !== undefined
              ? () => {
                  modals.closeAll();
                  openEditGitBrick(selectedNode.functionId);
                }
              : undefined
          }
        />
      ),
    });
  };
  return openEditor;
};

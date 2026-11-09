import { useEffect, useRef } from 'react';
import { Stack } from '@mantine/core';
import type {
  Edge,
  FunctionNode,
  NodeSlot,
  NodeType,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';

import type { TipSetId } from '../../../core/tips/tip-set-ids.ts';
import { useTipSetTrigger } from '../../../core/tips/useTipsStore.ts';
import useAllFunctions from '../../hooks/useAllFunctions.ts';
import { useWidgetRegistry } from '../../widgets/widgetRegistry.ts';
import { BrickDoc } from './BrickDoc.tsx';
import { EditorActions } from './editor/EditorActions.tsx';
import type { EditorDraft } from './editor/editor-draft.ts';
import { EditorTabs } from './editor/EditorTabs.tsx';
import { LabelField } from './editor/LabelField.tsx';
import { NodeHeading } from './editor/NodeHeading.tsx';
import { nodeView } from './editor/node-view.ts';
import { useFieldErrors } from './editor/useFieldErrors.ts';
import { useFocusInDialog } from './editor/useFocusInDialog.ts';
import { useNodeEdits } from './editor/useNodeEdits.ts';
import FunctionSyncAlert from './FunctionSyncAlert.tsx';
import { FocusInDialog } from './FocusInDialog.tsx';
import {
  aliasedOutputs,
  findEdgeActions,
  withSyncedSlots,
  type EdgeAction,
} from './node-edits.ts';

export { EditorDraft } from './editor/editor-draft.ts';
export {
  functionSettingError,
  functionSettingsConfig,
} from './editor/function-settings.ts';
export { SettingsEditor } from './editor/SettingsEditor.tsx';

/** Each editor's first-use tips: a Logic Brick's, a Link Brick's too, a Viz Brick's or an Input Brick's */
const EDITOR_TIP_SETS: Record<NodeType['type'], TipSetId> = {
  function: 'logic-brick-editor',
  vizWidget: 'viz-brick-editor',
  inpWidget: 'input-brick-editor',
};

interface NodeEditorProps {
  nodeToEdit: { nodeId?: number; node: NodeType };
  nodeAliases: Record<string, NodeSlot>;
  nodeInputValues: NamedVariable[];
  onApply: (
    nodeId: number,
    nodeType: NodeType,
    edgeActions: EdgeAction[],
    aliasBySlotKeyOverrides: Record<string, string>
  ) => void;
  onRemove: (nodeId: number) => void;
  nodesById: Record<number, NodeType>;
  /** The dagboard's bucket, whose source's bricks the alternatives are. */
  bucket?: string;
  edgesActual: Edge[];
  reOpenEditor: (selectedNode: NodeType, nodeId?: number) => void;
  /**
   * Closes the editor and opens Replace brick… on the node, or, with `synced`, the mapping
   * of its slots onto its brick's changed ones. For a function node the dagboard has already.
   */
  onReplace?: (synced?: FunctionNode) => void;
  /** Closes the editor and opens Edit this brick on the node's git library's brick. */
  onEditGitBrick?: () => void;
  /** What the editor holds, which it starts from when it comes back over its dialog. */
  draft?: EditorDraft;
}

/**
 * The editor of a brick or widget node in edit mode: its heading, its label, its brick's doc, its
 * tabs and its buttons. Save applies the node, its edges and its aliases to the dagboard at once.
 */
export function NodeEditor({
  nodeToEdit: initNodeToEdit,
  nodeAliases: existingNodeAliases,
  nodeInputValues,
  onApply,
  onRemove,
  nodesById,
  bucket,
  edgesActual,
  reOpenEditor,
  onReplace,
  onEditGitBrick,
  draft,
}: NodeEditorProps) {
  const widgets = useWidgetRegistry();
  const { refetch: fetchAllFunctions } = useAllFunctions();
  const nodeId = initNodeToEdit.nodeId || -1;
  const edits = useNodeEdits({
    initialNode: initNodeToEdit.node,
    nodeId,
    edgesActual,
    draft,
  });
  const { node: nodeToEdit, unchanged } = edits;

  const view = nodeView(nodeToEdit, widgets);
  const outputsWithAlias = aliasedOutputs({
    outputs: nodeToEdit.outputs || [],
    overrides: edits.aliases,
    nodeAliases: existingNodeAliases,
    nodeId,
  });
  const errors = useFieldErrors(nodeToEdit, view.tabSettings);
  const saveDisabled =
    errors.hasErrors || outputsWithAlias.some((o) => o.error);

  useEffect(() => {
    fetchAllFunctions();
  }, [fetchAllFunctions]);
  useTipSetTrigger(EDITOR_TIP_SETS[nodeToEdit.type], !view.isUnknownWidget);
  // Opened from a picker, in its place in the same dialog
  const root = useRef<HTMLDivElement>(null);
  useFocusInDialog(root);

  return (
    <Stack
      ref={root}
      data-tour="node-editor"
      data-node-type={nodeToEdit.type}
      data-node-new={nodeId === -1 || undefined}
    >
      {/* Shown in place of a picker, or of itself for another type, it takes the focus */}
      <FocusInDialog />
      {nodeToEdit.type == 'function' && (
        <FunctionSyncAlert
          functionName={nodeToEdit.functionId}
          nodeId={nodeId}
          node={initNodeToEdit.node as FunctionNode}
          onMap={unchanged ? onReplace : undefined}
          onSync={(inputs, outputs) => {
            const synced = withSyncedSlots(nodeToEdit, inputs, outputs);
            errors.syncInputs(nodeToEdit.inputs, synced.inputs);
            edits.setNode(synced);
          }}
        />
      )}
      <NodeHeading
        nodeType={nodeToEdit.type}
        title={view.title}
        icon={view.icon}
        isUnknownWidget={view.isUnknownWidget}
        initialNode={initNodeToEdit.node}
        nodeId={nodeId}
        bucket={bucket}
        reOpenEditor={reOpenEditor}
        onReplace={onReplace}
        unchanged={unchanged}
      />
      {view.label != undefined && (
        <LabelField label={view.label} onChange={edits.setLabel} />
      )}
      {nodeToEdit.type == 'function' && (
        <BrickDoc functionId={nodeToEdit.functionId} doc={nodeToEdit.doc} />
      )}
      <EditorTabs
        nodeId={nodeId}
        view={view}
        edits={edits}
        errors={errors}
        outputsWithAlias={outputsWithAlias}
        nodesById={nodesById}
        nodeAliases={existingNodeAliases}
      />
      <EditorActions
        functionNode={nodeToEdit.type == 'function' ? nodeToEdit : undefined}
        nodeInputValues={nodeInputValues}
        unchanged={unchanged}
        onEditGitBrick={onEditGitBrick}
        onRemove={nodeId !== -1 ? () => onRemove(nodeId) : undefined}
        onSave={() => {
          onApply(
            nodeId,
            nodeToEdit,
            findEdgeActions(edgesActual, edits.edges),
            edits.aliases
          );
        }}
        saveDisabled={saveDisabled}
      />
    </Stack>
  );
}

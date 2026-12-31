// A Logic Brick's code from a dagboard, in view mode and edit mode alike: whether it has code to
// show, and what opens it in the code editor.
import { useCallback } from 'react';
import { gitReference } from '@microquant/contracts/sources';
import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';

import { useBackend } from '../../core/backend/BackendProvider.tsx';
import useLayoutStore from '../../core/hooks/useLayoutStore.ts';
import { useShellSlotsIfAny } from '../../core/layouts/main-layout/ShellSlots.tsx';
import { useScopeIfAny } from '../../core/tenant/TenantProvider.tsx';
import { openPinnedBrickCode } from '../edit-mode/node/edit-git-brick/PinnedBrickCode.tsx';
import { useEditGitBrickModal } from '../edit-mode/node/edit-git-brick/useEditGitBrickModal.tsx';
import { useDagboardState } from '../providers/DagboardProvider/DagboardProvider.tsx';
import { viewFunctionNodeCodeWithInputs } from '../utils/viewFunctionNodeCodeWithInputs.ts';

type FunctionNode = Extract<NodeType, { type: 'function' }>;

/**
 * Whether a node is a brick whose code the user can see: a Logic or Link Brick, other than a
 * run-only one, whose code stays with its owner.
 */
export function useHasBrickCode() {
  const scope = useScopeIfAny();
  const { runOnlyBricks } = useShellSlotsIfAny();
  return useCallback(
    (node: NodeType | undefined): node is FunctionNode =>
      node?.type === 'function' &&
      (scope === null ||
        runOnlyBricks?.isRunOnly(node.functionId, scope) !== true),
    [scope, runOnlyBricks]
  );
}

/**
 * Opens a brick's code in the code editor, with the node's input values from the dagboard's last
 * run, so that it runs there as it ran here. A pinned brick's code opens read-only over the
 * dagboard, with Edit this brick… in edit mode, where the workspace has sources to commit to; any other brick's
 * opens on its own page, in a new tab, so the dagboard stays open in this one.
 */
export function useOpenBrickCode() {
  const scope = useScopeIfAny();
  const { workspaceSources } = useBackend();
  const openEditGitBrick = useEditGitBrickModal();
  const editing = useLayoutStore(
    (state) =>
      state.dashboardEditMode === 'layout' ||
      state.dashboardEditMode === 'graph'
  );
  // Read as the code opens, since every brick's results change them
  const dagboardState = useDagboardState();
  return useCallback(
    (node: FunctionNode, nodeId: number) => {
      const nodeInputValues = dagboardState().valuesByNodeId[nodeId]?.values ?? [];
      if (gitReference(node.functionId) !== undefined) {
        openPinnedBrickCode(
          node,
          nodeInputValues,
          editing && workspaceSources !== undefined
            ? () => openEditGitBrick(node.functionId)
            : undefined
        );
      } else if (scope !== null) {
        void viewFunctionNodeCodeWithInputs({ node, nodeInputValues, scope });
      }
    },
    [dagboardState, editing, workspaceSources, openEditGitBrick, scope]
  );
}

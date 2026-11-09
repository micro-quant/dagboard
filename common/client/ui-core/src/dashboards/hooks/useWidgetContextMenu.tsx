import { t } from '@microquant/model/core/i18n/locale';
import { useMemo } from 'react';
import { gitReference } from '@microquant/contracts/sources';
import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import {
  DELETE_ICON,
  EDIT_ICON,
} from '@microquant/ui-kit/core/utils/constants.ts';

import { useBackend } from '../../core/backend/BackendProvider.tsx';
import useLayoutStore from '../../core/hooks/useLayoutStore.ts';
import { useShellSlotsIfAny } from '../../core/layouts/main-layout/ShellSlots.tsx';
import { useScope } from '../../core/tenant/TenantProvider.tsx';
import { openPinnedBrickCode } from '../edit-mode/node/edit-git-brick/PinnedBrickCode.tsx';
import { useEditGitBrickModal } from '../edit-mode/node/edit-git-brick/useEditGitBrickModal.tsx';
import { usePublishGitBranchModal } from '../edit-mode/node/edit-git-brick/usePublishGitBranchModal.tsx';
import { useReplaceBrickModal } from '../edit-mode/node/replace/useReplaceBrickModal.tsx';
import { useEditorModal } from '../edit-mode/node/useEditorModal.tsx';
import { useNodeDebuggerModal } from '../edit-mode/view-node-data/hooks/useViewNodeDataModal.tsx';
import {
  useDagboardContext,
  useDagboardState,
} from '../providers/DagboardProvider/DagboardProvider.tsx';
import { BRICK_NAMES } from '../utils/brick-names.ts';
import { viewFunctionNodeCodeWithInputs } from '../utils/viewFunctionNodeCodeWithInputs.ts';
import { keepFocusAfterRemoving } from '../edit-mode/removal-focus.ts';
import { useLastingFocusChecks } from '../../core/utils/menu-focus.ts';
import useDashboardContextMenu, {
  type ContextMenuOption,
} from './useDashboardContextMenu.tsx';

interface WidgetContextMenuProps {
  node: NodeType;
  nodeId: number;
}

/**
 * A node's own actions while Edit is on, which its right-click menu lists before the dagboard's and
 * a widget's ⋯ lists alone: Edit first, the brick's own, View Data, and Remove last.
 */
export const useNodeActions = ({ node, nodeId }: WidgetContextMenuProps) => {
  // ** global state ** //
  const openNodeEditor = useEditorModal();
  const openDebugger = useNodeDebuggerModal();
  const openReplaceBrick = useReplaceBrickModal();
  const openEditGitBrick = useEditGitBrickModal();
  const openPublishGitBranch = usePublishGitBranchModal();
  const { workspaceSources, hostTokens } = useBackend();
  const scope = useScope();
  const { runOnlyBricks } = useShellSlotsIfAny();

  // Read when View Code opens, since every brick's results change them
  const dagboardState = useDagboardState();
  const removeNode = useDagboardContext((s) => s.removeNode);
  const keepFocus = useLastingFocusChecks();

  const isLayoutOrGraphMode = useLayoutStore(
    (state) =>
      state.dashboardEditMode === 'layout' ||
      state.dashboardEditMode === 'graph'
  );

  return useMemo(
    () =>
      [
        {
          key: 'edit-node',
          icon: <CustomIcon icon={EDIT_ICON} size="sm" />,
          title: t('Edit {brick}…', { brick: BRICK_NAMES[node.type] }),
          onClick: () => openNodeEditor(node, nodeId),
          condition: isLayoutOrGraphMode,
        },
        node.type === 'function'
          ? {
              key: 'replace-brick',
              icon: <CustomIcon icon="tabler:replace" size="sm" />,
              title: t('Replace brick…'),
              onClick: () => openReplaceBrick(nodeId),
              condition: isLayoutOrGraphMode,
            }
          : null,
        // A git library's brick changes as a commit of the user's own
        node.type === 'function' &&
        workspaceSources !== undefined &&
        gitReference(node.functionId) !== undefined
          ? {
              key: 'edit-git-brick',
              icon: <CustomIcon icon="tabler:git-branch" size="sm" />,
              title: t('Edit this brick…'),
              onClick: () => openEditGitBrick(node.functionId),
              condition: isLayoutOrGraphMode,
            }
          : null,
        // And those commits go to the user's fork
        node.type === 'function' &&
        workspaceSources !== undefined &&
        hostTokens !== undefined &&
        gitReference(node.functionId) !== undefined
          ? {
              key: 'publish-git-branch',
              icon: <CustomIcon icon="tabler:cloud-upload" size="sm" />,
              title: t('Publish my changes…'),
              onClick: () => openPublishGitBranch(node.functionId),
              condition: isLayoutOrGraphMode,
            }
          : null,
        // A run-only brick comes with no code to view
        node.type === 'function' &&
        runOnlyBricks?.isRunOnly(node.functionId, scope) !== true
          ? {
              key: 'view-code',
              icon: <CustomIcon icon="tabler:code" size="sm" />,
              title: t('View Code'),
              // A pinned brick's code opens read-only over the dagboard
              onClick: () =>
                gitReference(node.functionId) !== undefined
                  ? openPinnedBrickCode(
                      node,
                      dagboardState().valuesByNodeId[nodeId || -1]?.values ||
                        [],
                      workspaceSources !== undefined
                        ? () => openEditGitBrick(node.functionId)
                        : undefined
                    )
                  : viewFunctionNodeCodeWithInputs({
                      node,
                      nodeInputValues:
                        dagboardState().valuesByNodeId[nodeId || -1]?.values ||
                        [],
                      scope,
                    }),
              condition: isLayoutOrGraphMode,
            }
          : null,
        {
          key: 'view-data',
          icon: <CustomIcon icon="tabler:clipboard-data" size="sm" />,
          title: t('View Data'),
          onClick: () => openDebugger(node, nodeId),
          condition: isLayoutOrGraphMode,
        },
        // As the editor's Remove does, which Discard puts back. The ⋯ goes with the widget, so
        // the focus it would get back moves on to the next widget's control
        {
          key: 'remove-node',
          icon: <CustomIcon icon={DELETE_ICON} size="sm" />,
          title: t('Remove {brick}', { brick: BRICK_NAMES[node.type] }),
          color: 'red',
          onClick: () => {
            keepFocus(() => keepFocusAfterRemoving(document.activeElement));
            removeNode(nodeId);
          },
          condition: isLayoutOrGraphMode,
        },
      ].filter(Boolean) as ContextMenuOption[],
    [
      isLayoutOrGraphMode,
      node,
      nodeId,
      dagboardState,
      removeNode,
      keepFocus,
      openNodeEditor,
      openDebugger,
      openReplaceBrick,
      openEditGitBrick,
      openPublishGitBranch,
      workspaceSources,
      hostTokens,
      scope,
      runOnlyBricks,
    ]
  );
};

const useWidgetContextMenu = ({ node, nodeId }: WidgetContextMenuProps) => {
  // ** global state ** //
  const nodeActions = useNodeActions({ node, nodeId });

  // ** local vars ** //
  const additionalOptions: ContextMenuOption[] = useMemo(
    () => [
      ...nodeActions,
      {
        key: 'edit-node-divider',
        id: 'divider',
        condition: nodeActions.some((action) => action.condition),
      },
    ],
    [nodeActions]
  );

  // ** handlers ** //
  return useDashboardContextMenu(additionalOptions);
};
export default useWidgetContextMenu;

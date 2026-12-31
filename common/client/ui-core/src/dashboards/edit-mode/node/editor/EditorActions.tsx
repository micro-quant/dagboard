// The node editor's buttons: a brick's View Code and Edit this brick…, then Remove and Save. A run-only
// brick has no View Code: its code stays with its owner.
import { t } from '@microquant/model/core/i18n/locale';
import { Group, Tooltip } from '@mantine/core';
import { gitReference } from '@microquant/contracts/sources';
import type { FunctionNode } from '@microquant/model/dashboards/types/DashboardWrapper';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import CustomButton from '@microquant/ui-kit/core/custom/CustomButton.tsx';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { DELETE_ICON } from '@microquant/ui-kit/core/utils/constants.ts';

import { useShellSlotsIfAny } from '../../../../core/layouts/main-layout/ShellSlots.tsx';
import {
  useScope,
  useScopeIfAny,
} from '../../../../core/tenant/TenantProvider.tsx';
import { viewFunctionNodeCodeWithInputs } from '../../../utils/viewFunctionNodeCodeWithInputs.ts';
import { openPinnedBrickCode } from '../edit-git-brick/PinnedBrickCode.tsx';

export function EditorActions({
  functionNode,
  nodeInputValues,
  unchanged,
  onEditGitBrick,
  onRemove,
  onSave,
  saveDisabled,
}: {
  /** The node as the editor has it, where it's a function node, whose code Code opens. */
  functionNode: FunctionNode | undefined;
  /** The node's input values from the dagboard's last compute, which its code opens with. */
  nodeInputValues: NamedVariable[];
  /** Whether the editor has no changes, which Edit this brick… waits for. */
  unchanged: boolean;
  onEditGitBrick?: () => void;
  /** Removes the node, for a node the dagboard has already. */
  onRemove?: () => void;
  onSave: () => void;
  saveDisabled: boolean;
}) {
  const scope = useScopeIfAny();
  const { runOnlyBricks } = useShellSlotsIfAny();
  // A run-only brick comes with no code to open
  const runOnly =
    functionNode !== undefined &&
    scope !== null &&
    runOnlyBricks?.isRunOnly(functionNode.functionId, scope) === true;
  return (
    <Group justify="space-between">
      <Group>
        {functionNode && !runOnly && (
          <CodeButton
            node={functionNode}
            nodeInputValues={nodeInputValues}
            onEditGitBrick={unchanged ? onEditGitBrick : undefined}
          />
        )}
        {onEditGitBrick && (
          <Tooltip
            label={t("Apply or cancel this editor's changes first")}
            disabled={unchanged}
          >
            <CustomButton
              variant="outline"
              leftSection={<CustomIcon icon="tabler:git-branch" />}
              disabled={!unchanged}
              onClick={() => onEditGitBrick()}
              data-testid="edit-git-brick-open"
            >
              {t('Edit this brick…')}
            </CustomButton>
          </Tooltip>
        )}
      </Group>

      <Group>
        {onRemove && (
          <CustomButton
            color="red"
            onClick={() => {
              onRemove();
            }}
            leftSection={<CustomIcon icon={DELETE_ICON} />}
          >
            {t('Remove')}
          </CustomButton>
        )}
        <CustomButton
          data-tour="node-editor-save-button"
          onClick={() => {
            onSave();
          }}
          leftSection={<CustomIcon icon="tabler-device-floppy" />}
          disabled={saveDisabled}
        >
          {t('Save')}
        </CustomButton>
      </Group>
    </Group>
  );
}

/**
 * Opens the brick's code with the node's input values. A pinned brick's code opens read-only
 * over the dagboard, with Edit this brick… where `onEditGitBrick` is given.
 */
function CodeButton({
  node,
  nodeInputValues,
  onEditGitBrick,
}: {
  node: FunctionNode;
  nodeInputValues: NamedVariable[];
  onEditGitBrick: (() => void) | undefined;
}) {
  const scope = useScope();
  return (
    <CustomButton
      variant="outline"
      leftSection={<CustomIcon icon="tabler:code" />}
      onClick={() =>
        gitReference(node.functionId) !== undefined
          ? openPinnedBrickCode(node, nodeInputValues, onEditGitBrick)
          : viewFunctionNodeCodeWithInputs({
              node,
              nodeInputValues,
              scope,
            })
      }
    >
      {t('View Code')}
    </CustomButton>
  );
}

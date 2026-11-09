import { t } from '@microquant/model/core/i18n/locale';
import { useRef, type CSSProperties } from 'react';
import { ActionIcon, alpha, Group, Menu, Tooltip } from '@mantine/core';
import type { WidgetNodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { cv, EDIT_ICON } from '@microquant/ui-kit/core/utils/constants.ts';

import { focusTargetOnItem } from '../../core/utils/menu-focus.ts';
import { useEditorModal } from '../edit-mode/node/useEditorModal.tsx';
import { useNodeActions } from '../hooks/useWidgetContextMenu.tsx';
import { BRICK_NAMES } from '../utils/brick-names.ts';

const ICON_STYLE: CSSProperties = {
  border: 'none',
  backgroundColor: alpha(cv.default, 0.6),
};

/** The class of a widget's controls, which show in full on its hover or focus */
const NODE_ACTIONS_CLASS = 'node-actions';

/**
 * What a widget in edit mode shows on hover or keyboard focus: its pencil and ⋯ in full,
 * and dimmed until then where there's a pointer that hovers, so the widget's content reads first.
 * With reduced motion, neither they nor the widget's own hover style fade.
 */
export const REVEAL_NODE_ACTIONS = {
  '@media (hover: hover)': {
    [`& .${NODE_ACTIONS_CLASS}`]: {
      opacity: 0.55,
      transition: 'opacity 150ms ease',
    },
    [`&:hover .${NODE_ACTIONS_CLASS}, &:focus-within .${NODE_ACTIONS_CLASS}, & .${NODE_ACTIONS_CLASS}:has([aria-expanded="true"])`]:
      { opacity: 1 },
  },
  '@media (prefers-reduced-motion: reduce)': {
    [`&, & .${NODE_ACTIONS_CLASS}`]: { transition: 'none' },
  },
};

/** What a widget's controls are named by: its label, else its kind and the id edit mode shows. */
function widgetName(node: WidgetNodeType, nodeId: number) {
  return node.label?.trim() || `${BRICK_NAMES[node.type]} ${nodeId}`;
}

/**
 * A widget's controls while Edit is on: the pencil, which opens its brick's editor in one
 * click, and ⋯, the menu of its actions as its right-click menu lists them, Edit first and Remove
 * last. Each is named by the widget, as "Actions for Error rate".
 */
export function NodeActions({
  node,
  nodeId,
  style,
}: {
  node: WidgetNodeType;
  nodeId: number;
  style?: CSSProperties;
}) {
  // ** global state ** //
  const openNodeEditor = useEditorModal();
  const actions = useNodeActions({ node, nodeId });
  // The ⋯, which the dialogs its items open give the focus back to
  const menuRef = useRef<HTMLButtonElement>(null);

  // ** local vars ** //
  const name = widgetName(node, nodeId);
  const editLabel = t('Edit {brick}', { brick: name });
  const menuLabel = t('Actions for {name}', { name });

  return (
    <Group
      gap={2}
      wrap="nowrap"
      className={NODE_ACTIONS_CLASS}
      style={{ zIndex: 200, ...style }}
    >
      <Tooltip label={editLabel} openDelay={500}>
        <ActionIcon
          variant="default"
          style={ICON_STYLE}
          onClick={() => openNodeEditor(node, nodeId)}
          aria-label={editLabel}
          data-tour="widget-edit"
          data-item-control
        >
          <CustomIcon icon={EDIT_ICON} size="sm" />
        </ActionIcon>
      </Tooltip>
      <Menu position="bottom-end" shadow="md">
        {/* The target is the button's own parent, so the button gets its id, aria-haspopup and
            aria-expanded: a Tooltip between them would take them for its own box */}
        <Tooltip label={menuLabel} openDelay={500}>
          <Menu.Target>
            <ActionIcon
              ref={menuRef}
              variant="default"
              style={ICON_STYLE}
              aria-label={menuLabel}
              data-tour="widget-actions"
              data-item-control
            >
              <CustomIcon icon="tabler:dots-vertical" size="sm" />
            </ActionIcon>
          </Menu.Target>
        </Tooltip>
        <Menu.Dropdown
          miw={200}
          data-tour="widget-actions-menu"
          onClickCapture={focusTargetOnItem(menuRef)}
        >
          {actions
            .filter((action) => action.condition)
            .map((action) =>
              'id' in action ? (
                <Menu.Divider key={action.key} />
              ) : (
                <Menu.Item
                  key={action.key}
                  leftSection={action.icon}
                  color={action.color}
                  disabled={action.disabled}
                  onClick={action.onClick}
                  data-tour={`widget-actions-${action.key}`}
                >
                  {action.title}
                </Menu.Item>
              )
            )}
        </Menu.Dropdown>
      </Menu>
    </Group>
  );
}

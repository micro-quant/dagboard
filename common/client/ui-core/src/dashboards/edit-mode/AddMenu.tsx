import { t } from '@microquant/model/core/i18n/locale';
import { memo, useRef } from 'react';
import { ActionIcon, Menu, Text } from '@mantine/core';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import {
  ADD_ICON,
  cv,
  DAGBOARD_FUNCTION_ICON,
  DAGBOARD_INPUT_ICON,
  DAGBOARD_VIZ_ICON,
  LINK_BRICK_ICON,
} from '@microquant/ui-kit/core/utils/constants.ts';

import useLayoutStore from '../../core/hooks/useLayoutStore.ts';
import { useShellSlotsIfAny } from '../../core/layouts/main-layout/ShellSlots.tsx';
import { focusTargetOnItem } from '../../core/utils/menu-focus.ts';
import { useNewFunctionWidget } from './node/function/useNewFunctionWidget.tsx';
import { useNewInputWidget } from './node/input-widget/useNewInputWidget.tsx';
import { useNewVizWidget } from './node/viz-widget/useNewVizWidget.tsx';
import type { WidgetPlacement } from './placement.ts';

/** The menu's label, which its + has as its name and title */
export const addLabel = () => t('Add an Input, Logic, Link or Viz Brick');

/**
 * What the + adds: an Input Brick, a Logic Brick, a Link Brick or a Viz Brick. A Link
 * Brick is a Logic Brick that is an API or data client, so it's added as one, where one goes.
 */
export type AddedKind = 'input' | 'brick' | 'link' | 'chart';

/**
 * Opens the picker of an Input, Logic, Link or Viz Brick, as the edit footer's Input, Logic and
 * Viz Brick buttons did, for one that goes where the + was. Out of edit mode, as from an
 * empty dagboard's +, edit mode turns on first, so the new widget can be saved. Its component stays
 * mounted while a picker is open, which Escape closes.
 */
export function useAddWidget() {
  // ** global state ** //
  const openInput = useNewInputWidget();
  const openBrick = useNewFunctionWidget('logic');
  const openLink = useNewFunctionWidget('link');
  const openChart = useNewVizWidget();
  const setDashboardEditMode = useLayoutStore(
    (state) => state.setDashboardEditMode
  );

  // ** handlers ** //
  return (kind: AddedKind, placement?: WidgetPlacement) => {
    if (useLayoutStore.getState().dashboardEditMode === undefined) {
      setDashboardEditMode('layout');
    }
    const open = {
      input: openInput,
      brick: openBrick,
      link: openLink,
      chart: openChart,
    }[kind];
    open(placement);
  };
}

/**
 * The menu's choices, in its order: each one's kind, name, icon, hint and `data-tour` id, and for a
 * Logic or a Link Brick, when to pick it, which a new user can't tell from the hint alone
 */
export const ADD_ITEMS: {
  kind: AddedKind;
  name: string;
  icon: string;
  hint: string;
  when?: string;
  tourId: string;
}[] = [
  {
    kind: 'input',
    name: 'Input Brick',
    icon: DAGBOARD_INPUT_ICON,
    get hint() {
      return t('A text, a number, dates or a file to compute with');
    },
    tourId: 'dagboard-add-input',
  },
  {
    kind: 'brick',
    name: 'Logic Brick',
    icon: DAGBOARD_FUNCTION_ICON,
    get hint() {
      return t("Python that computes, yours or a library's");
    },
    get when() {
      return t(
        "Pick it to compute from other bricks' outputs, such as a model or a statistic."
      );
    },
    tourId: 'dagboard-add-logic',
  },
  {
    kind: 'link',
    name: 'Link Brick',
    icon: LINK_BRICK_ICON,
    get hint() {
      return t('Reads from or writes to an API, a file or a database');
    },
    get when() {
      return t(
        'Pick it to bring data in from outside, or send it out, such as from an API or to a file.'
      );
    },
    tourId: 'dagboard-add-link',
  },
  {
    kind: 'chart',
    name: 'Viz Brick',
    icon: DAGBOARD_VIZ_ICON,
    get hint() {
      return t('A chart, a table or a text that shows results');
    },
    tourId: 'dagboard-add-viz',
  },
];

/** The dagboard's + has one more choice, after Viz Brick: a Viz Brick in a new panel */
const NEW_PANEL_ITEM = {
  get name() {
    return t('Viz Brick in a new panel');
  },
  icon: 'tabler:row-insert-bottom',
  get hint() {
    return t('A chart, a table or a text, in a panel at the end of the tab');
  },
  tourId: 'dagboard-add-viz-new-panel',
};

/** The docs' page on Logic and Link Bricks, which the menu's Learn more opens */
const BRICKS_DOCS = 'bricks';

/**
 * The menu's four choices, each of which opens its picker, and with `onAddInNewPanel`, the Viz
 * Brick that goes in a new panel. Where the app has the docs' pages, Learn more opens their page on
 * bricks in a tab of its own, so the dagboard being edited stays as it is.
 */
export function AddMenuItems({
  onAdd,
  onAddInNewPanel,
}: {
  onAdd: (kind: AddedKind) => void;
  onAddInNewPanel?: () => void;
}) {
  const { docs, sitePages } = useShellSlotsIfAny();
  const bricksDocs =
    sitePages &&
    docs?.pages.some((page) => page.path === BRICKS_DOCS) &&
    sitePages.docs(BRICKS_DOCS);
  const items: (Omit<(typeof ADD_ITEMS)[number], 'kind'> & {
    onClick: () => void;
  })[] = [
    ...ADD_ITEMS.map((item) => ({ ...item, onClick: () => onAdd(item.kind) })),
    ...(onAddInNewPanel
      ? [{ ...NEW_PANEL_ITEM, onClick: onAddInNewPanel }]
      : []),
  ];
  return (
    <>
      {items.map(({ name, icon, hint, when, tourId, onClick }) => (
        <Menu.Item
          key={tourId}
          leftSection={<CustomIcon icon={icon} />}
          onClick={onClick}
          data-tour={tourId}
        >
          <Text size="sm">{name}</Text>
          <Text size="xs" c="dimmed">
            {hint}
          </Text>
          {when && (
            <Text size="xs" c="dimmed" fs="italic">
              {when}
            </Text>
          )}
        </Menu.Item>
      ))}
      {bricksDocs && (
        <>
          <Menu.Divider />
          <Menu.Item
            component="a"
            href={bricksDocs}
            target="_blank"
            rel="noopener"
            leftSection={<CustomIcon icon="tabler:book" />}
            data-tour="dagboard-add-learn-more"
          >
            <Text size="xs">{t('Learn more about Logic and Link Bricks')}</Text>
          </Menu.Item>
        </>
      )}
    </>
  );
}

/**
 * The + that adds an Input, Logic, Link or Viz Brick: one menu of the four, which
 * opens with the keyboard as with the pointer, for one that goes where `placement` says, or where
 * it says for the kind picked, as it's picked: the middle of the graph in view, or the selected
 * panel. With `newPanel`, the menu also adds a Viz Brick there, in a new panel. `variant`:
 * big in an empty dagboard, or floating at the canvas's corner while Edit is on. `describedBy` is
 * what describes the +, as a callout beside it, and `onOpen` is called as its menu opens.
 */
function AddMenu({
  placement,
  newPanel,
  variant = 'empty',
  tourId = 'dagboard-add',
  describedBy,
  onOpen,
}: {
  placement?:
    | WidgetPlacement
    | ((kind: AddedKind) => WidgetPlacement | undefined);
  newPanel?: () => WidgetPlacement | undefined;
  variant?: 'empty' | 'floating';
  tourId?: string;
  describedBy?: string;
  onOpen?: () => void;
}) {
  // ** global state ** //
  const add = useAddWidget();
  // The +, which the picker an item opens gives the focus back to
  const plusRef = useRef<HTMLButtonElement>(null);

  return (
    <Menu
      position={variant === 'floating' ? 'top-end' : 'bottom'}
      withArrow
      shadow="md"
      width={280}
      onOpen={onOpen}
    >
      <Menu.Target>
        <ActionIcon
          ref={plusRef}
          variant="filled"
          color={cv.primary}
          size="xl"
          radius="xl"
          aria-label={addLabel()}
          aria-describedby={describedBy}
          title={addLabel()}
          data-tour={tourId}
          style={
            variant === 'floating'
              ? { boxShadow: 'var(--mantine-shadow-md)' }
              : undefined
          }
        >
          <CustomIcon icon={ADD_ICON} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown
        data-tour="dagboard-add-menu"
        onClickCapture={focusTargetOnItem(plusRef)}
      >
        <AddMenuItems
          onAdd={(kind) =>
            add(
              kind,
              typeof placement === 'function' ? placement(kind) : placement
            )
          }
          onAddInNewPanel={newPanel && (() => add('chart', newPanel()))}
        />
      </Menu.Dropdown>
    </Menu>
  );
}

export default memo(AddMenu);

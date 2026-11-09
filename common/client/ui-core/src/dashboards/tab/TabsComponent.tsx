import { t } from '@microquant/model/core/i18n/locale';
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActionIcon, Menu, rem, Space, Tabs, Text } from '@mantine/core';
import { createStyles } from '@mantine/emotion';
import { useHotkeys } from '@mantine/hooks';
import { modals, openContextModal } from '@mantine/modals';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { useSearch } from '@tanstack/react-router';

import {
  focusTargetOnItem,
  refocusIfLost,
  useFocusChecks,
} from '../../core/utils/menu-focus.ts';
import { useIsLayoutMode } from '../edit-mode/useIsLayoutMode.ts';
import type { Size } from '../gridstack/gridsize-util.ts';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';
import { bricksPlacedIn } from '../providers/DagboardProvider/utils/dagboard-layout.ts';
import TabComponent from './TabComponent.tsx';
import { TabSettingsForm } from './TabSettingsForm.tsx';

const useStyles = createStyles(() => ({
  editOptions: {
    cursor: 'pointer !important',
    '& *': {
      cursor: 'pointer !important',
    },
  },
}));

// Where a tab's ⋯ and the + that adds a tab show, from the tab list's corner
type Spot = { left: number; top: number; width: number; height: number };

// The spots of the tab list's tabs and of the + after them, by the `data-spot` they carry. The
// buttons sit beside the tab list, not in it, since a tab list holds only tabs, so they're
// placed over their spots, which follow the tabs as they're renamed, added or wrap.
function useSpots(
  list: HTMLElement | null,
  row: HTMLElement | null,
  layout: string
) {
  const [spots, setSpots] = useState<Record<string, Spot>>({});
  useLayoutEffect(() => {
    if (!list || !row) return;
    const measure = () => {
      const origin = row.getBoundingClientRect();
      const next: Record<string, Spot> = {};
      list.querySelectorAll<HTMLElement>('[data-spot]').forEach((element) => {
        const box = element.getBoundingClientRect();
        next[element.dataset.spot!] = {
          left: box.left - origin.left,
          top: box.top - origin.top,
          width: box.width,
          height: box.height,
        };
      });
      setSpots((previous) =>
        JSON.stringify(previous) === JSON.stringify(next) ? previous : next
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    list.querySelectorAll('[data-spot]').forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [list, row, layout]);
  return spots;
}

// The spot of the + that adds a tab, after the tabs
const ADD_SPOT = 'add-tab';

// A tab's name wraps, where Mantine's tab keeps it on one line, breaking a word only where it's
// longer than the row
const TAB_NAME = { whiteSpace: 'normal', overflowWrap: 'anywhere' } as const;

// Whether a key goes to the page itself, with the focus on no element of it
const focusOnNothing = (event: KeyboardEvent) =>
  event.target === document.body || event.target === document.documentElement;

function TabsComponent() {
  const { classes } = useStyles();
  const { layout } = useSearch({
    strict: false,
  }) as { layout: Size | undefined };
  const dashboardInPrintMode = layout === 'report';
  const tabIds = useDagboardContext((s) => s.dashboard.tabIds);
  const tabsById = useDagboardContext((s) => s.tabsById);
  const nodesById = useDagboardContext((s) => s.nodesById);
  const outputPanelsById = useDagboardContext((s) => s.outputPanelsById);
  const createNewTab = useDagboardContext((s) => s.createNewTab);
  const deleteTab = useDagboardContext((s) => s.deleteTab);
  const updateTab = useDagboardContext((s) => s.updateTab);
  const isRootDagboard = useDagboardContext((s) => s.isRootDagboard);
  const layoutMode = useIsLayoutMode();
  const keepFocus = useFocusChecks();
  const isLayoutMode = isRootDagboard && layoutMode;
  const activeTabId = useDagboardContext((s) => s.activeTabId || tabIds[0]!);
  const setActiveTabId = useDagboardContext((s) => s.setActiveTabId);
  const setShowsEveryTab = useDagboardContext((s) => s.setShowsEveryTab);
  // Edit mode, or a dagboard of more than one tab, shows the tab list
  const withTabList = isLayoutMode || tabIds.length > 1;
  const [row, setRow] = useState<HTMLDivElement | null>(null);
  const [list, setList] = useState<HTMLDivElement | null>(null);
  // Each tab's ⋯, by the tab's id, which the dialogs its items open give the focus back to
  const optionButtons = useRef<Record<string, HTMLButtonElement | null>>({});
  const spots = useSpots(
    list,
    row,
    `${isLayoutMode} ${tabIds.map((id) => tabsById[id]?.name).join('\u0000')}`
  );
  // A report shows every tab, so the dagboard's computes answer every tab's widgets
  useEffect(() => {
    setShowsEveryTab(dashboardInPrintMode);
  }, [dashboardInPrintMode, setShowsEveryTab]);
  const goToNextTab = () => {
    const activeTabIdx = tabIds.indexOf(activeTabId);
    const newTabIdx = (activeTabIdx + 1) % tabIds.length;
    setActiveTabId(tabIds[newTabIdx]!);
  };

  const openTabModal = (tabId: string) => {
    modals.open({
      title: t('Edit tab'),
      children: (
        <TabSettingsForm
          name={tabsById[tabId]!.name}
          onSave={(name) => {
            updateTab(tabId, { name });
            modals.closeAll();
          }}
        />
      ),
    });
  };

  const openDeletionModal = (tabId: string) => {
    // The bricks in it go with it, so it says how many
    const bricks = bricksPlacedIn(
      { nodesById, outputPanelsById, tabsById },
      tabsById[tabId]!.outputPanelIds,
      tabId
    ).length;
    openContextModal({
      modal: 'DeletionModal',
      title: t('Delete tab'),
      innerProps: {
        message:
          bricks > 0
            ? t('{count, plural, one {This will delete the "{tab}" tab and the brick in it.} other {This will delete the "{tab}" tab and the # bricks in it.}}', { count: bricks, tab: tabsById[tabId]!.name })
            : t('This will delete the "{tab}" tab.', { tab: tabsById[tabId]!.name }),
        subtitle: t("This can't be undone"),
        confirmButtonText: t('Delete'),
        confirmInputText: tabsById[tabId]!.name,
        // The tab whose ⋯ it came from, which may not be the one shown
        onDelete: () => {
          // The tab's ⋯, which the dialog gives the focus back to, goes with it, so the focus
          // goes to the tab shown then
          keepFocus(() =>
            refocusIfLost(() => [
              list?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'),
            ])
          );
          deleteTab(tabId);
          if (activeTabId == tabId) {
            goToNextTab();
          }
        },
      },
    });
  };

  // Tab goes to the next tab of a dagboard that has more than one only while the focus is on
  // nothing, the page itself. Anywhere else, on a field, a button or a link, as the toolbar's icons,
  // in a code editor, which types it, or on the graph, its boxes or a resize handle,
  // Tab moves the focus on as the browser does, so it never traps it. A report shows every tab
  // and has no tab list, so there Tab always moves the focus, and the tab shown after it stays.
  // Only the page's own dagboard takes it: a subdagboard beside it, shown or hidden while Edit is
  // on, has tabs of its own, and one key switches one tab list.
  const nextTabKey = (event: KeyboardEvent) => {
    if (!focusOnNothing(event)) return;
    event.preventDefault();
    goToNextTab();
  };
  useHotkeys(
    isRootDagboard && tabIds.length > 1 && !dashboardInPrintMode
      ? [['tab', nextTabKey, { preventDefault: false }]]
      : [],
    []
  );

  return dashboardInPrintMode ? (
    tabIds.map((tabId, i) => {
      return <TabComponent tabId={tabId} tabIndex={i} key={tabId} />;
    })
  ) : (
    <Tabs value={activeTabId}>
      {withTabList ? (
        // The tab list holds only the tabs, so the arrow keys move between them and nothing else,
        // and the buttons beside them, each tab's ⋯ and the + that adds a tab, sit over their spots
        //
        <div
          ref={setRow}
          className="display-none-during-browser-print"
          style={{ position: 'relative' }}
        >
          <Tabs.List ref={setList}>
            {tabIds.map((tabId) => (
              <Tabs.Tab
                key={tabId}
                value={tabId}
                data-spot={tabId}
                onClick={() => {
                  setActiveTabId(tabId);
                }}
                // Room for its ⋯, in rem as the button is, so the name stays clear of it at
                // larger text sizes. No wider than the row, so a long name wraps in it, and the ⋯
                // after it stays on the screen
                style={{
                  paddingRight: isLayoutMode ? rem(34) : undefined,
                  maxWidth: '100%',
                }}
              >
                <Text style={TAB_NAME}>{tabsById[tabId]!.name}</Text>
              </Tabs.Tab>
            ))}
            {isLayoutMode && (
              <div
                data-spot={ADD_SPOT}
                aria-hidden
                style={{ width: rem(42) }}
              />
            )}
          </Tabs.List>
          {isLayoutMode &&
            tabIds.map((tabId, i) => {
              const tabName = tabsById[tabId]!.name;
              const spot = spots[tabId];
              return (
                // The tab's ⋯, a menu of its actions, at the tab's right, centred on its height
                <Menu key={tabId} shadow="md" width={200}>
                  <Menu.Target>
                    <ActionIcon
                      ref={(button) => {
                        optionButtons.current[tabId] = button;
                      }}
                      data-tour={`tab-${i}-options-button`}
                      className={classes.editOptions}
                      style={{
                        position: 'absolute',
                        top: `${(spot?.top ?? 0) + (spot?.height ?? 0) / 2}px`,
                        left: `${(spot?.left ?? 0) + (spot?.width ?? 0)}px`,
                        transform: 'translate(-100%, -50%)',
                        zIndex: 200,
                      }}
                      aria-label={t('Actions for {name}', { name: tabName })}
                    >
                      <CustomIcon icon="tabler:dots-vertical" size="sm" />
                    </ActionIcon>
                  </Menu.Target>
                  <Menu.Dropdown
                    onClickCapture={focusTargetOnItem(
                      () => optionButtons.current[tabId]
                    )}
                  >
                    <Menu.Label>{t('Tab options')}</Menu.Label>
                    <Menu.Item
                      data-tour={`tab-${i}-options-edit-tab`}
                      leftSection={<CustomIcon icon="tabler:edit" size="sm" />}
                      onClick={() => openTabModal(tabId)}
                    >
                      {t('Edit tab…')}
                    </Menu.Item>
                    {tabIds.length > 1 && (
                      <Menu.Item
                        data-tour={`tab-${i}-options-delete-tab`}
                        color="red"
                        // The theme's red text, which passes AA, where the item's own is red.6
                        c="var(--mantine-color-red-text)"
                        leftSection={
                          <CustomIcon icon="tabler:trash" size="sm" />
                        }
                        onClick={() => openDeletionModal(tabId)}
                      >
                        {t('Delete tab…')}
                      </Menu.Item>
                    )}
                  </Menu.Dropdown>
                </Menu>
              );
            })}
          {isLayoutMode && (
            // A button, not a tab, so an arrow key never adds a tab, centred in its spot
            <div
              style={{
                position: 'absolute',
                ...spots[ADD_SPOT],
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <ActionIcon
                data-tour="tab-new-tab"
                variant="subtle"
                color="gray"
                aria-label={t('Add a tab')}
                onClick={() => {
                  const newTabId = createNewTab();
                  setActiveTabId(newTabId);
                }}
              >
                <CustomIcon icon="tabler:plus" size="sm" />
              </ActionIcon>
            </div>
          )}
        </div>
      ) : (
        <Space h="md" />
      )}
      {tabIds.map((tabId, i) => {
        const content = activeTabId == tabId && (
          <TabComponent tabId={tabId} tabIndex={i} />
        );
        // With no tab list, the one tab's content is a plain block: a tab panel would be named by
        // a tab that isn't there
        return withTabList ? (
          <Tabs.Panel key={tabId} value={tabId}>
            {content}
          </Tabs.Panel>
        ) : (
          <div key={tabId}>{content}</div>
        );
      })}
    </Tabs>
  );
}

export default memo(TabsComponent);

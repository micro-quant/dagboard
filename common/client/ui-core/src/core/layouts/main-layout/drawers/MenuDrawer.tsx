import { Fragment, useMemo } from 'react';
import { Box, Divider, Group, NavLink, Text } from '@mantine/core';
import { modals } from '@mantine/modals';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import {
  ASSISTANT_ICON,
  DAGBOARD_FUNCTION_ICON,
  DELETE_ICON,
  INFO_ICON,
  NEW_PAGE_ID,
  RESET_ICON,
} from '@microquant/ui-kit/core/utils/constants.ts';
import { Link, useLocation, useSearch } from '@tanstack/react-router';

import useReportModeControls from '../../../../dashboards/components/print-mode/hooks/useReportModeControls.ts';
import { useDagboardMenuStore } from '../../../../dashboards/edit-mode/dagboard-menu.ts';
import { useEditOffered } from '../../../../dashboards/edit-mode/edit-offered.ts';
import { newFunctionPage } from '../../../../functions/utils/fn-utils.ts';
import {
  useAssistantReady,
  useHasAssistant,
  useOpenAssistant,
} from '../../../ai-assistant/hooks/useAskAssistant.ts';
import {
  CONVERT_CODE_ICON,
  useCodeImportStore,
} from '../../../code-import/useCodeImportStore.ts';
import useAppRouter from '../../../hooks/useAppRouter.tsx';
import useLayoutStore from '../../../hooks/useLayoutStore.ts';
import useOverlayStore from '../../../hooks/useOverlayStore.ts';
import AboutContent from '../../../overlays/AboutContent.tsx';
import KeyboardShortcutsModal from '../../../overlays/KeyboardShortcutsModal.tsx';
import { useScope } from '../../../tenant/TenantProvider.tsx';
import { useTipsToggle } from '../../../tips/useTipsSaver.ts';
import { useTipsStore } from '../../../tips/useTipsStore.ts';
import { openSettings } from '../../../user-settings/openSettings.ts';
import {
  useShellSlots,
  type MenuItem,
  type SharedMenuGroup,
} from '../ShellSlots.tsx';

// What the menu calls each shared group
const SHARED_MENU_GROUP_LABELS: Record<SharedMenuGroup, string> = {
  Dagboards: 'Dagboards',
  Functions: 'Logic Bricks',
  Workspace: 'Workspace',
  'Help & Settings': 'Help & Settings',
};

/**
 * The main menu, as a list in the left drawer, on a page that keeps the header, as studio's
 * do, above the page's own navbar. The header's menu button and its dropdown are gone: no menu is
 * on the right of a top bar. Its groups, titles and `data-tour` ids are the menu's as they were, and
 * the first group's title is the tips' `Open settings` anchor. The single-user app's left drawer is
 * its sidebar, which has these entries already.
 */
const MenuDrawer = () => {
  // ** global state ** //
  const scope = useScope();
  const { account, version, licenses } = useShellSlots();

  // Only for a backend with the conversion of code, whose modal says so in the store
  const codeImport = useCodeImportStore((state) => state.available);
  const { push } = useAppRouter();
  const pathname = useLocation({
    select: (location) => location.pathname,
  });
  const { layout } = useSearch({ strict: false });
  const { exitReportMode } = useReportModeControls();
  const dashboardEditMode = useLayoutStore((state) => state.dashboardEditMode);
  const setDashboardEditMode = useLayoutStore(
    (state) => state.setDashboardEditMode
  );
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  const editOffered = useEditOffered();

  // Only while a dagboard is open, whose page gives it
  const explainDagboard = useTipsStore((state) => state.explainDagboard);
  const hasAssistant = useHasAssistant();
  const assistantReady = useAssistantReady();
  const openAssistant = useOpenAssistant();
  const { on: tipsOn, toggle: toggleTips } = useTipsToggle();
  // Only while a dagboard is open, whose page gives it
  const dagboardMenu = useDagboardMenuStore((state) => state.menu);

  // local state

  // local vars
  // Any page path with dashboards/<something> in it, as before
  const isViewingDashboard = /^\/(.+\/)?dashboards\/.+$/.test(
    scope.links.pagePath(pathname)
  );

  const sharedMenuItems: Record<SharedMenuGroup, MenuItem[]> = useMemo(
    () => ({
      Dagboards: [
        {
          title: 'New Dagboard',
          icon: 'tabler:layout-dashboard',
          type: 'anchor',
          href: scope.links.storedDashboard(
            scope.rootOrg,
            scope.privateBucket,
            NEW_PAGE_ID
          ),
        },
        isViewingDashboard && {
          title: 'View Dagboard',
          icon: 'tabler:layout-dashboard',
          type: 'button',
          onClick: () => {
            setDashboardEditMode(undefined);
            exitReportMode();
          },
          disabled:
            !isViewingDashboard ||
            (dashboardEditMode === undefined && layout !== 'report'),
        },
        // Not on a phone, where a dagboard is only viewed
        isViewingDashboard &&
          editOffered && {
          title: 'Edit Dagboard',
          icon: 'tabler:edit',
          type: 'button',
          onClick: () => {
            setDashboardEditMode('layout');
            exitReportMode();
          },
          disabled:
            !isViewingDashboard ||
            (dashboardEditMode != undefined && layout !== 'report'),
        },
        // The report and its PDF are Share's, in its PDF tab
        // Without what the assistant needs first, its panel opens on it, such as the key form. With
        // the assistant's robot, as each way to the assistant has
        explainDagboard &&
          hasAssistant && {
            title: 'Explain this dagboard',
            icon: ASSISTANT_ICON,
            type: 'button',
            onClick: assistantReady ? explainDagboard : openAssistant,
            disabled: false,
            ...(!assistantReady && {
              description:
                'With an AI key, the assistant explains what it does and how to use its inputs.',
            }),
          },
        // The open dagboard's own, which the edit footer had: Reset while it has changes
        dagboardMenu && {
          title: 'Reset dagboard',
          icon: RESET_ICON,
          type: 'button',
          onClick: () => dagboardMenu.reset?.(),
          disabled: dagboardMenu.reset === undefined,
        },
        dagboardMenu?.remove && {
          title: 'Delete dagboard',
          icon: DELETE_ICON,
          type: 'button',
          onClick: dagboardMenu.remove,
          disabled: false,
        },
      ].filter(Boolean) as MenuItem[],
      Functions: [
        {
          title: 'New Logic Brick',
          // Its anchor from before it was renamed
          tourId: 'main-menu-New Function',
          icon: DAGBOARD_FUNCTION_ICON,
          type: 'anchor',
          href: scope.links.function(newFunctionPage(scope)),
          target: '_blank',
        },
      ],
      // What brings work into the workspace, whose backup and restore are in Settings' Storage
      //
      Workspace: codeImport
        ? [
            {
              title: 'Convert a notebook or code',
              icon: CONVERT_CODE_ICON,
              type: 'button',
              onClick: () => setActiveOverlay({ type: 'convertCode' }),
              disabled: false,
            },
          ]
        : [],
      'Help & Settings': [
        {
          title: tipsOn ? 'Hide tips' : 'Show tips again',
          icon: 'tabler:bulb',
          type: 'button',
          onClick: toggleTips,
          disabled: false,
        },
        // The only place that shows the keys, as the app's Learn more is
        {
          title: 'Keyboard shortcuts',
          icon: 'tabler:keyboard',
          type: 'button',
          onClick: () => {
            modals.open({
              title: 'Keyboard shortcuts',
              size: 'xl',
              children: <KeyboardShortcutsModal />,
            });
          },
          disabled: false,
        },
        {
          title: 'About',
          icon: INFO_ICON,
          type: 'button',
          onClick: () => {
            modals.open({
              contentEditable: false,
              size: 'md',
              children: <AboutContent version={version} licenses={licenses} />,
            });
          },
          disabled: false,
        },
        // At the first section
        {
          title: 'User Settings',
          icon: 'tabler:settings',
          type: 'button',
          onClick: () => openSettings(),
          disabled: false,
        },
        account && {
          title: 'Logout',
          icon: 'tabler:logout',
          type: 'button',
          onClick() {
            // must be a button, when using anchor, it was not making a network call and not logging out in test/prod
            account.logout();
          },
          disabled: false,
        },
      ].filter(Boolean) as MenuItem[],
    }),
    [
      isViewingDashboard,
      editOffered,
      dashboardEditMode,
      setDashboardEditMode,
      exitReportMode,
      layout,
      scope,
      account,
      codeImport,
      setActiveOverlay,
      explainDagboard,
      hasAssistant,
      assistantReady,
      openAssistant,
      tipsOn,
      toggleTips,
      dagboardMenu,
    ]
  );

  // Each shared group that has entries
  const menuGroups = useMemo(
    () =>
      (Object.keys(sharedMenuItems) as SharedMenuGroup[])
        .filter((label) => sharedMenuItems[label].length > 0)
        .map((label) => ({
          label: SHARED_MENU_GROUP_LABELS[label],
          items: sharedMenuItems[label],
        })),
    [sharedMenuItems]
  );

  return (
    <Box data-testid="menu-drawer" px="xs" pb="sm">
      {/* Beside the drawer's close button, at its outer top corner */}
      <Group h={52} pl={48} wrap="nowrap">
        <Text fw={500}>Menu</Text>
      </Group>

      {account && (
        <Box px="sm" pb="xs">
          <account.UserCard />
        </Box>
      )}

      {menuGroups.map(({ label, items }, i) => (
        <Fragment key={label}>
          {i > 0 && <Divider my={6} />}
          <Text
            size="xs"
            c="dimmed"
            fw={500}
            px="sm"
            py={6}
            data-menu-label
            data-tour={i === 0 ? 'Open settings' : undefined}
          >
            {label}
          </Text>
          {items.map((item, index) =>
            item.type === 'anchor' ? (
              <NavLink
                data-tour={item.tourId ?? `main-menu-${item.title}`}
                component={Link}
                to={item.href}
                onClick={(e) => {
                  if (item.target === '_blank') return;

                  e.preventDefault();
                  push(item.href);
                }}
                leftSection={<CustomIconWrapper icon={item.icon} size="sm" />}
                key={index}
                target={item.target}
                label={<MenuItemTitle item={item} />}
              />
            ) : (
              <NavLink
                data-tour={item.tourId ?? `main-menu-${item.title}`}
                component="button"
                onClick={item.onClick}
                key={index}
                leftSection={<CustomIconWrapper icon={item.icon} size="sm" />}
                disabled={item.disabled}
                label={<MenuItemTitle item={item} />}
              />
            )
          )}
        </Fragment>
      ))}
    </Box>
  );
};

// The item's title, and its description under it
const MenuItemTitle = ({ item }: { item: MenuItem }) =>
  item.description ? (
    <>
      {item.title}
      <Text size="xs" c="dimmed">
        {item.description}
      </Text>
    </>
  ) : (
    item.title
  );

export default MenuDrawer;

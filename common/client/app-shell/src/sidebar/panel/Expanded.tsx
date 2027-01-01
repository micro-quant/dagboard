// The sidebar expanded: the logo and its collapse button, Make and Search, the shell's sections and
// the groups of favorites and recent ones, which scroll, and the foot.
import { ActionIcon, Box, Button, Group, NavLink, ScrollArea, Stack, Tooltip, UnstyledButton } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import MainLogo from '@microquant/ui-core/core/layouts/main-layout/header/MainLogo.tsx';
import { useShellSlots } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import useLayoutStore from '@microquant/ui-core/core/hooks/useLayoutStore.ts';
import type { SpotlightSearchType } from '@microquant/ui-core/core/overlays/spotlight/spotlight-context.ts';
import { useScope } from '@microquant/ui-core/core/tenant/TenantProvider.tsx';
import { useOpenSearch } from '@microquant/ui-core/core/overlays/spotlight/useOpenSearch.ts';
import { useUserSettingsMutations } from '@microquant/ui-core/core/user-settings/index.ts';
import { openSettings } from '@microquant/ui-core/core/user-settings/openSettings.ts';
import { FavoriteStar } from '@microquant/ui-core/dashboards/toolbar/FavoriteStar.tsx';
import { SEARCH_ICON } from '@microquant/ui-kit/core/utils/constants.ts';
import { Link } from '@tanstack/react-router';
import { MAKE_ICON, openMakeDialog } from '../../make/make.ts';
import { LearnMore } from '../LearnMore.tsx';
import { useShownItems } from '../shown-items.ts';
import type { GroupKind, RecentItem } from '../useRecentItems.ts';
import { collapse } from './drawer.ts';
import { FootEntry } from './FootEntry.tsx';
import { icon, LEARN_MORE_ICON, SETTINGS_ICON } from './icons.tsx';
import { HOME_ACTIVE, useIsOpen } from './open-page.ts';
import { RecentGroup } from './RecentGroup.tsx';
import { SidebarRow } from './SidebarRow.tsx';
import type { Classes } from './styles.ts';
import { useSidebarGroups } from './useSidebarGroups.ts';

const COLLAPSE_ICON = 'tabler:layout-sidebar-left-collapse';

/** The Search category each kind's Show all opens: the bricks' group lists the Logic Bricks. */
const SEARCH_AT: Record<GroupKind, SpotlightSearchType> = { dagboards: 'dashboards', bricks: 'functions', links: 'links' };

/** The sidebar expanded, whose collapse button turns it into the rail, or on a phone puts it away. */
export function Expanded({ classes, narrow }: { classes: Classes; narrow: boolean }) {
  const scope = useScope();
  const openSearch = useOpenSearch();
  const openSearchAt = useLayoutStore((state) => state.openSpotlight);
  const { sidebarSections, sidebarFoot } = useShellSlots();
  const sections = useShownItems(sidebarSections);
  const foot = useShownItems(sidebarFoot);
  const groups = useSidebarGroups();
  const { toggleFavoriteDashboard, toggleFavoriteBrick } = useUserSettingsMutations();
  const isOpen = useIsOpen();
  const row = { root: classes.item, label: classes.itemLabel, section: classes.itemSection };
  const toggle = ({ dagboard, id }: RecentItem) =>
    void (dagboard ? toggleFavoriteDashboard(dagboard.org, dagboard.dashboardId, dagboard.bucket) : toggleFavoriteBrick(id));

  return (
    <Stack className={classes.panel} gap={18} px={12} pt={12} pb={12} data-testid="sidebar">
      <Group justify="space-between" wrap="nowrap" pr={6} pl={10} mih={30} style={{ flexShrink: 0 }}>
        <UnstyledButton component={Link} to={scope.links.home(scope.rootOrg)} aria-label={t('Home')} activeOptions={HOME_ACTIVE} style={{ display: 'flex' }}>
          <MainLogo h={22} />
        </UnstyledButton>
        <Tooltip label={t('Collapse the sidebar')}>
          <ActionIcon variant="subtle" className={classes.iconButton} aria-label={t('Collapse the sidebar')} onClick={() => collapse(narrow)}>
            {icon(COLLAPSE_ICON)}
          </ActionIcon>
        </Tooltip>
      </Group>

      <Stack gap={10} style={{ flexShrink: 0 }}>
        <Button fullWidth className={classes.make} leftSection={icon(MAKE_ICON)} onClick={openMakeDialog} data-testid="sidebar-make">
          {t('Make')}
        </Button>
        <UnstyledButton className={classes.search} onClick={openSearch} aria-label={t('Search')}>
          {icon(SEARCH_ICON)}
          {t('Search')}
        </UnstyledButton>
      </Stack>

      {/* The padding is the viewport's, which clips, so the active row's ring shows whole. It
          keeps three rows' height in a short window, where the whole panel scrolls instead */}
      <ScrollArea style={{ flex: 1, minHeight: 120 }} mx={-12} type="auto" styles={{ viewport: { paddingInline: 12, paddingBlock: 1 } }}>
        {sections.length > 0 && (
          <Stack gap={2} mb={18}>
            {sections.map((item) => (
              <SidebarRow key={item.title} item={item} classNames={row} active={item.type === 'anchor' && isOpen(item.href)} />
            ))}
          </Stack>
        )}
        {groups.length > 0 && (
          <Stack gap={18}>
            {groups.map((group) => (
              <RecentGroup
                key={group.title}
                classes={classes}
                group={group}
                action={(item) => <FavoriteStar favorite={item.starred} name={item.label} onClick={() => toggle(item)} />}
                onShowAll={(kind) => openSearchAt(SEARCH_AT[kind])}
              />
            ))}
          </Stack>
        )}
      </ScrollArea>

      <Stack gap={8} style={{ flexShrink: 0 }}>
        <LearnMore
          position="top"
          target={
            <NavLink component="button" label={t('Learn more')} classNames={row} leftSection={icon(LEARN_MORE_ICON)} rightSection={icon('tabler:chevron-up')} />
          }
        />
        {foot.map((item) => (
          <FootEntry key={item.title} classes={classes} row={row} item={item} />
        ))}
        <Box className={classes.foot}>
          <NavLink component="button" label={t('Settings')} classNames={row} leftSection={icon(SETTINGS_ICON)} onClick={() => openSettings()} />
        </Box>
      </Stack>
    </Stack>
  );
}

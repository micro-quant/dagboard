// The sidebar collapsed to its rail: the home, expand, Make and Search, the shell's sections and a
// menu per group, then at the foot Learn more, the shell's entries and Settings.
import { Box, Stack } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import { useShellSlots } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { useOpenSearch } from '@microquant/ui-core/core/overlays/spotlight/useOpenSearch.ts';
import { openSettings } from '@microquant/ui-core/core/user-settings/openSettings.ts';
import { SEARCH_ICON } from '@microquant/ui-kit/core/utils/constants.ts';
import { MAKE_ICON, openMakeDialog } from '../../make/make.ts';
import { LearnMore } from '../LearnMore.tsx';
import { useShownItems } from '../shown-items.ts';
import { setRail } from './drawer.ts';
import { icon, LEARN_MORE_ICON, SETTINGS_ICON } from './icons.tsx';
import { useIsOpen } from './open-page.ts';
import { RailButton } from './RailButton.tsx';
import { RailEntry } from './RailEntry.tsx';
import { RailHome } from './RailHome.tsx';
import { RailMenu } from './RailMenu.tsx';
import type { Classes } from './styles.ts';
import { useSidebarGroups } from './useSidebarGroups.ts';

const EXPAND_ICON = 'tabler:layout-sidebar-left-expand';

/** The sidebar collapsed: a column of icons with tooltips. */
export function Rail({ classes }: { classes: Classes }) {
  const openSearch = useOpenSearch();
  const { sidebarSections, sidebarFoot } = useShellSlots();
  const sections = useShownItems(sidebarSections);
  const foot = useShownItems(sidebarFoot);
  const groups = useSidebarGroups();
  const isOpen = useIsOpen();

  return (
    // A scrollbar would leave its buttons no room in its width: it scrolls, in a short window,
    // with none
    <Stack className={classes.panel} gap={8} align="center" py={14} px={10} style={{ scrollbarWidth: 'none' }} data-testid="sidebar-rail">
      <RailHome classes={classes} />
      <RailButton classes={classes} label={t('Expand the sidebar')} icon={icon(EXPAND_ICON, 'md')} onClick={() => setRail(false)} />
      <RailButton classes={classes} label={t('Make')} icon={icon(MAKE_ICON, 'md')} className={classes.railNew} variant="filled" onClick={openMakeDialog} />
      <RailButton classes={classes} label={t('Search')} icon={icon(SEARCH_ICON, 'md')} onClick={openSearch} />
      {sections.map((item) => (
        <RailEntry key={item.title} classes={classes} item={item} active={item.type === 'anchor' && isOpen(item.href)} />
      ))}
      {groups.map((group) => (
        <RailMenu key={group.title} classes={classes} group={group} />
      ))}

      <Box style={{ flex: 1 }} />
      <LearnMore position="right-end" target={<RailButton classes={classes} label={t('Learn more')} icon={icon(LEARN_MORE_ICON, 'md')} />} />
      {foot.map((item) => (
        <RailEntry key={item.title} classes={classes} item={item} color={item.status !== undefined ? 'var(--sidebar-accent)' : undefined} />
      ))}
      <RailButton classes={classes} label={t('Settings')} icon={icon(SETTINGS_ICON, 'md')} onClick={() => openSettings()} />
    </Stack>
  );
}

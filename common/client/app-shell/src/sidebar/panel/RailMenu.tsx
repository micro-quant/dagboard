// A group of favorites and recent ones in the sidebar's rail: an icon that opens a menu of it.
import type { ReactNode } from 'react';
import { Box, Menu, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import { BRICK_ICON, LINK_BRICK_ICON } from '@microquant/ui-kit/core/utils/constants.ts';
import { Link } from '@tanstack/react-router';
import type { SidebarGroup } from '../groups.ts';
import { icon } from './icons.tsx';
import { Mark } from './Mark.tsx';
import { useIsOpen } from './open-page.ts';
import { RailButton } from './RailButton.tsx';
import { MONO, type Classes } from './styles.ts';

const DAGBOARDS_ICON = 'tabler:layout-dashboard';
const FAVORITES_ICON = 'tabler:star';

/**
 * Each group's icon: the star for Favorites, and its kind's for the others, the plain brick for the
 * bricks of any kind.
 */
const GROUP_ICONS: Record<SidebarGroup['kind'], string> = {
  favorites: FAVORITES_ICON,
  dagboards: DAGBOARDS_ICON,
  bricks: BRICK_ICON,
  links: LINK_BRICK_ICON,
};

/** A group's icon in the rail, in the sidebar's icon colour. */
function railIcon(classes: Classes, kind: SidebarGroup['kind']): ReactNode {
  return (
    <Box component="span" className={classes.groupIcon}>
      {icon(GROUP_ICONS[kind], 'md')}
    </Box>
  );
}

/**
 * A group in the rail: its icon opens a menu that lists it, with a favorite's star where the group
 * lists other ones too.
 */
export function RailMenu({ classes, group: { title: label, kind, items, empty, marked } }: { classes: Classes; group: SidebarGroup }) {
  const isOpen = useIsOpen();
  return (
    <Menu position="right-start" shadow="md" withinPortal>
      <Menu.Target>
        <RailButton classes={classes} label={label} icon={railIcon(classes, kind)} />
      </Menu.Target>
      <Menu.Dropdown miw={220} maw={320}>
        <Menu.Label>{label}</Menu.Label>
        {items?.length === 0 && empty !== undefined && (
          <Text size="sm" c="dimmed" px="sm" py={4}>
            {empty}
          </Text>
        )}
        {items?.map((item) => (
          <Menu.Item
            key={item.id}
            component={Link}
            to={item.href}
            leftSection={<Mark classes={classes} item={item} />}
            rightSection={
              marked && item.starred ? (
                <Text component="span" className={classes.menuStar} role="img" aria-label={t('Favorite')}>
                  {icon('tabler:star-filled')}
                </Text>
              ) : undefined
            }
            fw={isOpen(item.href) ? 700 : undefined}
            aria-current={isOpen(item.href) ? 'page' : undefined}
          >
            <Text size="sm" truncate ff={item.kind === 'dagboards' ? undefined : MONO} title={item.label}>
              {item.label}
            </Text>
            {item.source !== undefined && (
              <Text size="xs" c="dimmed" truncate>
                {item.source}
              </Text>
            )}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}

// A group of favorites and recent ones in the sidebar, under its small mono label.
import type { ReactNode } from 'react';
import { Box, Group, NavLink, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { SidebarGroup } from '../groups.ts';
import type { RecentItem } from '../useRecentItems.ts';
import { Mark } from './Mark.tsx';
import { useIsOpen } from './open-page.ts';
import type { Classes } from './styles.ts';

/**
 * A group of favorites and recent ones, with the open one highlighted. Without `empty`, it says
 * nothing when it has none. Each row's `action` shows on hover, or always for a favorite in a
 * `marked` group.
 */
export function RecentGroup({ classes, group: { title, items, empty, marked }, action }: {
  classes: Classes;
  group: SidebarGroup;
  action: (item: RecentItem) => ReactNode;
}) {
  const isOpen = useIsOpen();
  return (
    <Box component="section" aria-label={title}>
      <Group justify="space-between" wrap="nowrap" pl={10} pr={4} mb={4} gap={4} mih={22}>
        <Text component="h2" className={classes.label}>
          {title}
        </Text>
      </Group>
      {items?.length === 0 && empty !== undefined && <Text className={classes.empty}>{empty}</Text>}
      <Stack gap={2}>
        {items?.map((item) => {
          const link = (
            <NavLink
              key={item.id}
              component={Link}
              to={item.href}
              label={item.label}
              // The full name, which a long one's row cuts
              title={item.label}
              description={item.source}
              classNames={{
                root: classes.item,
                label: item.kind === 'dagboards' ? classes.itemLabel : classes.brickName,
                description: classes.source,
                section: classes.itemSection,
              }}
              leftSection={<Mark classes={classes} item={item} />}
              active={isOpen(item.href)}
              aria-current={isOpen(item.href) ? 'page' : undefined}
              noWrap
            />
          );
          // Beside the link, not in it, as a button can't be inside a link
          return (
            <Box key={item.id} className={classes.actionRow} data-marked={marked || undefined}>
              {link}
              {action(item)}
            </Box>
          );
        })}
      </Stack>
    </Box>
  );
}

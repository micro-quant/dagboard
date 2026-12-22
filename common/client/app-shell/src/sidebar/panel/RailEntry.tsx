// An entry of the shell's in the sidebar's rail, as an icon with its tooltip.
import { ActionIcon, Tooltip } from '@mantine/core';
import type { SidebarItem } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { Link } from '@tanstack/react-router';
import { icon } from './icons.tsx';
import { LINK_ACTIVE } from './open-page.ts';
import { RailButton } from './RailButton.tsx';
import type { Classes } from './styles.ts';

/** An entry of the shell's in the rail: a link in this tab, or a button. */
export function RailEntry({ classes, item, active = false, color }: { classes: Classes; item: SidebarItem; active?: boolean; color?: string }) {
  if (item.type === 'button') {
    return <RailButton classes={classes} label={item.title} icon={icon(item.icon, 'md', color)} onClick={item.onClick} disabled={item.disabled} />;
  }
  return (
    <Tooltip label={item.title} position="right">
      <ActionIcon
        component={Link}
        to={item.href}
        target={item.target}
        reloadDocument={item.reloadDocument}
        activeOptions={LINK_ACTIVE}
        variant={active ? 'light' : 'subtle'}
        className={classes.iconButton}
        aria-label={item.title}
        aria-current={active ? 'page' : undefined}
      >
        {icon(item.icon, 'md', color)}
      </ActionIcon>
    </Tooltip>
  );
}

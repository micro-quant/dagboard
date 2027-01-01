// An entry of the shell's in the sidebar, as a row, such as a sample's or Link AI's.
import { NavLink } from '@mantine/core';
import type { SidebarItem } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { Link } from '@tanstack/react-router';
import { LINK_ACTIVE } from './open-page.ts';

/** A row's classes: its root, its label and its icon's section. */
export type RowClassNames = Record<'root' | 'label' | 'section', string>;

/** An entry of the shell's, as a row: a link in this tab, or a button. */
export function SidebarRow({ item, classNames, active = false }: { item: SidebarItem; classNames: RowClassNames; active?: boolean }) {
  const shared = { label: item.title, description: item.description, classNames, leftSection: <CustomIconWrapper icon={item.icon} size="sm" />, 'data-tour': `sidebar-${item.title}` };
  return item.type === 'anchor' ? (
    <NavLink {...shared} component={Link} to={item.href} target={item.target} reloadDocument={item.reloadDocument} activeOptions={LINK_ACTIVE} active={active} aria-current={active ? 'page' : undefined} />
  ) : (
    <NavLink {...shared} component="button" onClick={item.onClick} disabled={item.disabled} />
  );
}

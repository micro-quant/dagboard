// An entry of the shell's at the sidebar's foot, between Learn more and Settings.
import { Text, UnstyledButton } from '@mantine/core';
import type { SidebarFootItem } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { icon } from './icons.tsx';
import { SidebarRow, type RowClassNames } from './SidebarRow.tsx';
import type { Classes } from './styles.ts';

/** A button with a status, such as Link AI while no AI is linked, as a card that says it, or else a row. */
export function FootEntry({ classes, row, item }: { classes: Classes; row: RowClassNames; item: SidebarFootItem }) {
  return item.status !== undefined && item.type === 'button' ? (
    <UnstyledButton className={classes.card} onClick={item.onClick} disabled={item.disabled}>
      {icon(item.icon, 'md', 'var(--sidebar-accent)')}
      {item.title}
      <Text component="span" className={classes.status}>
        {item.status}
      </Text>
    </UnstyledButton>
  ) : (
    <SidebarRow item={item} classNames={row} />
  );
}

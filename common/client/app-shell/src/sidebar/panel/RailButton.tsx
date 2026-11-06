// An icon of the sidebar's rail, with its tooltip.
import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import { ActionIcon, Tooltip } from '@mantine/core';
import type { Classes } from './styles.ts';

type RailButtonProps = { classes: Classes; label: string; icon: ReactNode; variant?: 'subtle' | 'filled' } & Omit<
  ComponentPropsWithoutRef<'button'>,
  'children'
>;

/**
 * An icon of the rail, named by its tooltip, `filled` as Make is. A menu's target passes it its ref
 * and handlers.
 */
export const RailButton = forwardRef<HTMLButtonElement, RailButtonProps>(function RailButton({ classes, label, icon: shown, variant = 'subtle', ...others }, ref) {
  return (
    <Tooltip label={label} position="right">
      <ActionIcon ref={ref} variant={variant} className={classes.iconButton} aria-label={label} {...others}>
        {shown}
      </ActionIcon>
    </Tooltip>
  );
});

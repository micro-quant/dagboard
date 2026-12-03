import {
  forwardRef,
  useState,
  type FocusEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { ActionIcon, Button, Loader, Tooltip } from '@mantine/core';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

interface ToolbarButtonProps {
  label: string;
  icon: string;
  /** What its tooltip says, its label unless given, and never a shortcut */
  tooltip?: ReactNode;
  /** For a toggle, whether it's on */
  pressed?: boolean;
  /** Looks disabled and does nothing, but still takes the hover and focus that show a tooltip */
  disabled?: boolean;
  loading?: boolean;
  /** While its press is pending, a spinner in place of its icon */
  busy?: boolean;
  /** Its label beside its icon, as Edit and Graph have on a wide screen */
  showLabel?: boolean;
  onClick?: () => void;
  tourId: string;
  /**
   * The id of a text that says more about it, such as why it's off, which a screen reader reads
   * with its name
   */
  describedBy?: string;
}

/**
 * A button of a page's top bar, the dagboard's toolbar or the brick's bar: its icon, with
 * its label beside it where `showLabel` asks for it, its label as its tooltip and its name
 * for a screen reader, and a toggle shown pressed while it's on. A disabled one shows no tooltip of
 * its own, so a Tooltip around it can give the reason.
 * A Tooltip or a Menu.Target around it reaches the button through its ref and these props.
 */
export const ToolbarButton = forwardRef<HTMLButtonElement, ToolbarButtonProps>(
  (
    {
      label,
      icon,
      tooltip = label,
      pressed,
      disabled = false,
      loading,
      busy = false,
      showLabel = false,
      onClick,
      tourId,
      describedBy,
      ...wrapperProps
    },
    ref
  ) => {
    // The icon's tooltip closes once it's clicked, as when Full screen moves the button from under
    // the pointer, and opens again once the pointer comes back or the focus has left it. Not as the
    // pointer leaves: the tooltip, which stays open a moment after the pointer leaves so that it
    // can move onto it, would show again for that moment, and take an Escape meant for the page
    const [quiet, setQuiet] = useState(false);
    // A Tooltip around it, such as a disabled one's reason, listens for these too
    const passed = wrapperProps as {
      onMouseEnter?: (e: MouseEvent) => void;
      onBlur?: (e: FocusEvent) => void;
    };
    const shared = {
      ...wrapperProps,
      ref,
      variant: pressed ? 'light' : 'subtle',
      color: pressed ? undefined : 'gray',
      // In the text's colour while it's off, so it doesn't look disabled
      c: pressed || disabled ? undefined : 'var(--mantine-color-text)',
      loading,
      'aria-label': label,
      'aria-pressed': pressed,
      'aria-disabled': disabled || undefined,
      'aria-busy': busy || undefined,
      // Its own description stays while a Tooltip around it, which describes it only while
      // open, is closed
      ...(describedBy && { 'aria-describedby': describedBy }),
      'data-disabled': disabled || undefined,
      onClick: (e: MouseEvent) => {
        if (disabled) {
          e.preventDefault();
          return;
        }
        setQuiet(true);
        onClick?.();
      },
      onMouseEnter: (e: MouseEvent) => {
        setQuiet(false);
        passed.onMouseEnter?.(e);
      },
      onBlur: (e: FocusEvent) => {
        setQuiet(false);
        passed.onBlur?.(e);
      },
      'data-tour': tourId,
    };
    const shownIcon = busy ? (
      <Loader size="1.125rem" color="currentColor" />
    ) : (
      <CustomIcon icon={icon} size="sm" />
    );
    const button = showLabel ? (
      <Button {...shared} size="compact-sm" leftSection={shownIcon}>
        {label}
      </Button>
    ) : (
      <ActionIcon {...shared} size="md">
        {shownIcon}
      </ActionIcon>
    );
    // The same Tooltip around it whether it's off or not, only disabled while it's off: a tree that
    // changed with it would replace the button, and the keyboard's focus with it
    return (
      <Tooltip
        label={tooltip}
        withArrow
        disabled={disabled}
        opened={quiet ? false : undefined}
      >
        {button}
      </Tooltip>
    );
  }
);
ToolbarButton.displayName = 'ToolbarButton';

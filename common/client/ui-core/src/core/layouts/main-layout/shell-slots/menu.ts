// The menus' entries that an edition adds: the sidebar's, the spotlight's and the ⋯'s, the main
// menu's shared groups, the shortcuts the shortcuts dialog lists, and the signed-in user's card.
import type { ComponentType } from 'react';
import type { CustomIconProps } from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

interface MenuItemBase {
  title: string;
  icon: CustomIconProps['icon'];
  /** A line under the title, such as what an item needs first. */
  description?: string;
  /** The item's `data-tour` anchor, when it isn't `main-menu-<title>`, such as an item renamed since others pointed at it. */
  tourId?: string;
}

interface AnchorMenuItem extends MenuItemBase {
  type: 'anchor';
  href: string;
  target?: string;
  /**
   * Whether the link loads a page the host serves outside the router, such as the single-user app's
   * gallery, which is the dagboard.ai site's.
   */
  reloadDocument?: boolean;
}

export interface ButtonMenuItem extends MenuItemBase {
  type: 'button';
  onClick: () => void;
  disabled: boolean;
}

export type MenuItem = AnchorMenuItem | ButtonMenuItem;

/** An entry that an edition adds to the sidebar, the one menu. */
export type SidebarItem = MenuItem & {
  /** Whether it shows now. It's called on every render of the sidebar. Without it, it always shows. */
  useShown?: () => boolean;
};

/** An entry of the sidebar's foot, which stands out as a card that says its status when it has one. */
export type SidebarFootItem = SidebarItem & {
  /** Such as Set up AI's "Not set up". */
  status?: string;
};

/**
 * Where a keyboard shortcut works, which the Keyboard shortcuts page groups them by, in this order:
 * on every page, in a dagboard, in the brick editor, and in the assistant.
 */
export type ShortcutPlace = 'everywhere' | 'dagboards' | 'editor' | 'assistant';

/** A keyboard shortcut, as the shortcuts dialog lists it. */
export interface KeyboardShortcut {
  /** Where it works, such as All, which the page shows as its group where it names no `places`. */
  pages: string;
  /** Where it works, each a group of the page it's listed in. */
  places?: ShortcutPlace[];
  /**
   * Its keys, as the dialog shows them, such as ⌘ + K: each key, joined by " + ", with ⌘ for the key
   * that is Command on a Mac and Ctrl elsewhere, and Alt for the one that is Option on a Mac.
   */
  shortcut: string;
  action: string;
  description: string;
}

/**
 * The main menu's own groups, which every edition shows. Workspace has the bundles' entries, so
 * it's left out for a backend without bundles.
 */
export type SharedMenuGroup =
  | 'Dagboards'
  | 'Functions'
  | 'Workspace'
  | 'Help & Settings';

/** The signed-in user, for an edition with a login. */
export interface ShellAccount {
  /** The user card at the top of the main menu and the mobile menu. */
  UserCard: ComponentType;
  logout: () => void;
}

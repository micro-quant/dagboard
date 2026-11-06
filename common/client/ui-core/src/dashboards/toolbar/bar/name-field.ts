import { shortcutLetter } from '@microquant/ui-kit/core/utils/layout-keys.ts';

/** Ctrl/⌘+S, as the edit session's Save takes it, on any layout. */
export const isSaveKey = (event: {
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  key: string;
  code: string;
}) =>
  (event.ctrlKey || event.metaKey) &&
  !event.altKey &&
  shortcutLetter(event) === 's';

/**
 * The name field's width: as wide as the name typed, or the name while it's empty, with room
 * for the caret, from 12 to 40 characters.
 */
export const nameWidth = (typed: string, name: string) =>
  `${Math.min(Math.max((typed || name).length + 4, 12), 40)}ch`;

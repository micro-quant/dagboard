// The parts that the Input and Viz Brick pickers share: the search, a widget's name on its
// card, what the picker says when the search matches none of its widgets, and how many match, as
// a screen reader hears it.
import { t } from '@microquant/model/core/i18n/locale';
import { Text, VisuallyHidden } from '@mantine/core';

import type { PickerKind } from './AskForWidget.tsx';

/**
 * Whether the search, ignoring case and the spaces around it, is in a widget's name: every widget
 * for an empty one.
 */
export function matchesSearch(
  { subType }: { subType: string },
  search: string
): boolean {
  return subType.toLowerCase().includes(search.trim().toLowerCase());
}

/** What the picker says when its search matches none of its widgets. */
export function NoWidgetMatches({
  kind,
  search,
}: {
  kind: PickerKind;
  search: string;
}) {
  return (
    <Text
      c="dimmed"
      size="sm"
      ta="center"
      my="md"
      data-testid="no-widget-matches"
    >
      {kind === 'input'
        ? t('No Input Brick matches "{search}"', { search: search.trim() })
        : t('No Viz Brick matches "{search}"', { search: search.trim() })}
    </Text>
  );
}

/**
 * How many of the picker's widgets the search matches, or that none does, for a screen reader: the
 * cards change under the search box, which keeps the focus. The region stays mounted and empty
 * for the empty search, as a screen reader says a status region's changes, not a region that
 * arrives with its text.
 */
export function WidgetSearchStatus({
  kind,
  search,
  count,
}: {
  kind: PickerKind;
  search: string;
  count: number;
}) {
  const typed = search.trim();
  const said =
    typed === ''
      ? ''
      : count === 0
        ? kind === 'input'
          ? t('No Input Brick matches "{search}"', { search: typed })
          : t('No Viz Brick matches "{search}"', { search: typed })
        : kind === 'input'
          ? t('{count, plural, one {# Input Brick matches} other {# Input Bricks match}}', { count })
          : t('{count, plural, one {# Viz Brick matches} other {# Viz Bricks match}}', { count });
  return (
    <VisuallyHidden role="status" data-testid="widget-search-status">
      {said}
    </VisuallyHidden>
  );
}

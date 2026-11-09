import { t } from '@microquant/model/core/i18n/locale';
import { useRef } from 'react';
import { Badge, Group, SegmentedControl, Text } from '@mantine/core';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import { refocusIfLost, useFocusChecks } from '../../../core/utils/menu-focus.ts';
import { FAVORITE_TAG } from './data-list-processing/utils/DBMD-list-processing-utils.ts';

/**
 * A tag as a chip that toggles it in the list's filter, filled while it's picked: a button,
 * so that it takes the focus and toggles with Enter and Space, inside a dagboard's card too, whose
 * link it doesn't follow.
 */
export function TagChip({
  tag,
  count,
  picked,
  onToggle,
  size = 'sm',
}: {
  tag: string;
  /** How many dagboards in the list have it, which the chip bar shows */
  count?: number;
  picked: boolean;
  onToggle: (tag: string) => void;
  size?: 'sm' | 'md';
}) {
  const favorite = tag === FAVORITE_TAG;
  return (
    <Badge
      component="button"
      type="button"
      size={size}
      variant={picked ? 'filled' : 'default'}
      aria-pressed={picked}
      className="mantine-focus-auto"
      style={{ cursor: 'pointer' }}
      leftSection={
        favorite ? <CustomIcon icon="tabler:star" size="xs" /> : undefined
      }
      rightSection={
        count === undefined ? undefined : (
          <Text span inherit c={picked ? undefined : 'dimmed'}>
            {count}
          </Text>
        )
      }
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggle(tag);
      }}
      data-tag={tag}
    >
      {favorite ? t('Favorites') : tag}
    </Badge>
  );
}

/**
 * The list's tags above it, each with how many dagboards have it, the favorites first: a click
 * toggles a tag in the filter, Clear resets it, and with several picked, Any or All says whether a
 * dagboard needs one of them or all of them. It wraps at a narrow width. Clear goes as it clears
 * the tags, so the focus it had goes to the bar's first chip rather than falling to the page.
 */
export function TagChipBar({
  counts,
  selectedTags,
  tagMatch,
  onToggle,
  onClear,
  onMatch,
}: {
  counts: { tag: string; count: number }[];
  selectedTags: string[];
  tagMatch: 'any' | 'all';
  onToggle: (tag: string) => void;
  onClear: () => void;
  onMatch: (match: 'any' | 'all') => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const keepFocus = useFocusChecks();
  if (counts.length === 0) {
    return null;
  }
  return (
    <Group
      ref={bar}
      gap={6}
      px="sm"
      wrap="wrap"
      role="group"
      aria-label={t('Filter by tag')}
      data-testid="tag-chip-bar"
    >
      {counts.map(({ tag, count }) => (
        <TagChip
          key={tag}
          tag={tag}
          count={count}
          picked={selectedTags.includes(tag)}
          onToggle={onToggle}
          size="md"
        />
      ))}
      {selectedTags.length > 0 && (
        <Badge
          component="button"
          type="button"
          size="md"
          variant="subtle"
          className="mantine-focus-auto"
          style={{ cursor: 'pointer' }}
          leftSection={<CustomIcon icon="tabler:x" size="xs" />}
          onClick={() => {
            keepFocus(() =>
              refocusIfLost(() => [
                bar.current?.querySelector<HTMLElement>('[data-tag]'),
              ])
            );
            onClear();
          }}
        >
          {t('Clear')}
        </Badge>
      )}
      {selectedTags.length > 1 && (
        <SegmentedControl
          size="xs"
          aria-label={t('Match')}
          data={[
            { value: 'any', label: t('Any') },
            { value: 'all', label: t('All') },
          ]}
          value={tagMatch}
          onChange={(value) => onMatch(value as 'any' | 'all')}
        />
      )}
    </Group>
  );
}

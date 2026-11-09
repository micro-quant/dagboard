import { t } from '@microquant/model/core/i18n/locale';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { VisuallyHidden } from '@mantine/core';
import { Spotlight } from '@mantine/spotlight';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

/** How long the search's text and results stay unchanged before the region says how many show. */
export const RESULTS_SAID_AFTER_MS = 500;

/**
 * The spotlight's search box, and the result that ↑/↓ select, as a screen reader hears it: the
 * focus stays in the search box while ↑/↓ move through the results, which Mantine marks only with
 * data-selected, so a screen reader hears the selected one from a live region under it. The same
 * region says how many results show once the typed `query` and the results, while `loading` is
 * false, stay unchanged a moment, so that typing doesn't interrupt each key, and says nothing for
 * the empty search, which Search opens on.
 */
export const SearchBox = ({
  query,
  loading,
}: {
  query: string;
  loading: boolean;
}) => {
  const [selectedSaid, setSelectedSaid] = useState('');
  const region = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (query.trim() === '') {
      setSelectedSaid('');
      return;
    }
    if (loading) return;
    const timer = setTimeout(() => {
      const count =
        region.current
          ?.closest('[role="dialog"]')
          ?.querySelectorAll('[data-action]').length ?? 0;
      setSelectedSaid(
        count === 0
          ? t('No results')
          : t('{count, plural, one {# result} other {# results}}', { count })
      );
    }, RESULTS_SAID_AFTER_MS);
    return () => clearTimeout(timer);
  }, [query, loading]);
  return (
    <>
      <Spotlight.Search
        aria-label={t('Search dagboards and bricks')}
        placeholder={t('Search...')}
        leftSection={<CustomIcon icon="tabler:search" />}
        onKeyDown={(event) => sayTheSelected(event, setSelectedSaid)}
      />
      <VisuallyHidden
        ref={region}
        role="status"
        aria-live="polite"
        aria-atomic
      >
        {selectedSaid}
      </VisuallyHidden>
    </>
  );
};

/**
 * After ↑ or ↓ in the search box, once Spotlight has moved its selection, says the selected
 * result: its first line, its name, and where it is among the results.
 */
function sayTheSelected(
  event: KeyboardEvent<HTMLInputElement>,
  say: (text: string) => void
) {
  if (event.nativeEvent.isComposing) return;
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const dialog = event.currentTarget.closest('[role="dialog"]');
  // Spotlight moves it in its own handler, after this one
  queueMicrotask(() => {
    const actions = [
      ...(dialog?.querySelectorAll<HTMLElement>('[data-action]') ?? []),
    ];
    const selected = actions.find((action) =>
      action.hasAttribute('data-selected')
    );
    if (!selected) return;
    const name = (
      selected.querySelector('p')?.textContent ??
      selected.textContent ??
      ''
    ).trim();
    say(
      t('{name}, {position} of {count}', {
        name,
        position: actions.indexOf(selected) + 1,
        count: actions.length,
      })
    );
  });
}

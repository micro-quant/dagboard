// A list in Settings that couldn't be read, such as Sources' or Environments' Python environment:
// why, said as it shows, and Try again, which reads it again in place, so that the user needn't
// close Settings to retry.
import { useEffect, useRef } from 'react';
import { Stack, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

import { CardButton } from '../../user-settings/SettingsParts.tsx';

/**
 * Why the list couldn't be read, as an alert, and Try again. The alert remounts with each failed
 * read, `failedAt`, so a read that fails again is said again, rather than left as the same text.
 */
export function ListFailure({
  text,
  failedAt,
  reading,
  onRetry,
  'data-testid': testId,
}: {
  text: string;
  /** When the last read failed, which tells one failure from the next. */
  failedAt: number;
  /** Whether the list is being read again, while Try again waits. */
  reading: boolean;
  onRetry: () => void;
  'data-testid': string;
}) {
  return (
    <Stack gap={4} align="flex-start" data-testid={testId}>
      <Text key={failedAt} size="xs" c="red" role="alert">
        {text}
      </Text>
      <CardButton
        loading={reading}
        onClick={onRetry}
        data-testid={`${testId}-retry`}
      >
        {t('Try again')}
      </CardButton>
    </Stack>
  );
}

/**
 * Where the focus goes once Try again has read the list: Try again goes with the failure, so the
 * focus it had would fall to the page, and moves instead to the list's first control that
 * `controls` selects, its first button by default, or to the list itself where it has none.
 * `listed` is whether the list is read; call `retried` as Try again is pressed, and put `list` on
 * the list's element.
 */
export function useRetryFocus<T extends HTMLElement>(
  listed: boolean,
  controls = 'button:not(:disabled)'
) {
  const list = useRef<T>(null);
  const retrying = useRef(false);
  useEffect(() => {
    if (!listed || !retrying.current) return;
    retrying.current = false;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const target =
      list.current?.querySelector<HTMLElement>(controls) ?? list.current;
    target?.focus({ preventScroll: true });
  }, [listed, controls]);
  return {
    list,
    retried: () => {
      retrying.current = true;
    },
  };
}

// The Widgets section's list of the packages installed.
import { useEffect, useRef } from 'react';
import { Input, Stack, Text } from '@mantine/core';
import type { InstalledWidget } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import { InstalledPackage } from './InstalledPackage.tsx';

const nameOf = ({ record }: InstalledWidget) => record.name;

/**
 * The packages `installed`, or None yet once the list is read and empty. A package the user
 * removes takes its Remove, which had the focus, with it, so the focus goes to the next package's
 * Remove, else the one before, else None yet, rather than falling to the page.
 */
export function InstalledPackages({
  installed,
  isPending,
}: {
  installed: InstalledWidget[];
  isPending: boolean;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const noneRef = useRef<HTMLParagraphElement>(null);
  // The packages as last drawn, and the one the user confirmed the removal of
  const shown = useRef<string[]>([]);
  const removing = useRef<string | null>(null);

  useEffect(() => {
    const names = installed.map(nameOf);
    const at = shown.current.indexOf(removing.current ?? '');
    shown.current = names;
    if (at === -1 || names.includes(removing.current!)) return;
    removing.current = null;
    const focused = document.activeElement;
    if (focused !== null && focused !== document.body) return;
    const removes = [
      ...(listRef.current?.querySelectorAll<HTMLElement>(
        '[data-testid="remove-widget"]'
      ) ?? []),
    ];
    (removes[at] ?? removes[at - 1] ?? noneRef.current)?.focus();
  }, [installed]);

  return (
    <Input.Wrapper label={t('Installed')}>
      {!isPending && installed.length === 0 && (
        <Text
          ref={noneRef}
          size="sm"
          mt={4}
          tabIndex={-1}
          data-testid="no-widgets"
        >
          {t('None yet.')}
        </Text>
      )}
      <Stack ref={listRef} gap="xs" mt={4}>
        {installed.map((widget) => (
          <InstalledPackage
            key={nameOf(widget)}
            widget={widget}
            onRemove={() => {
              removing.current = nameOf(widget);
            }}
          />
        ))}
      </Stack>
    </Input.Wrapper>
  );
}

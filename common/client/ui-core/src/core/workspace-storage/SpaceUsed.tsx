// Storage's Space used: how much the site uses, whether the browser keeps its copy of the
// workspace when storage is low, and the button that asks it to.
import { useEffect, useRef, useState } from 'react';
import { Group, Stack, Text, VisuallyHidden } from '@mantine/core';
import type { WorkspaceStorageStatus } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';
import { useQueryClient } from '@tanstack/react-query';

import { useBackend } from '../backend/BackendProvider.tsx';
import { CardButton, SettingsGroup } from '../user-settings/SettingsParts.tsx';
import { sizesOf } from './storage-text.ts';
import { askToKeep } from './workspace-storage.ts';

/**
 * The space group, once the status is read. Workspace storage keeps it mounted from the start, so
 * the browser's answer to Ask the browser stays shown while the status is read again.
 *
 * The answer is said once: a refusal, in a status region, as it appears under the button, which
 * keeps the focus. A yes takes the button away, so the focus goes to the line that now says the
 * browser keeps its copy, which a screen reader then reads, rather than to the page, outside the
 * Settings dialog; where the focus went somewhere else meanwhile, the status region says it.
 */
export function SpaceUsed({
  status: data,
}: {
  status: WorkspaceStorageStatus | undefined;
}) {
  const { storage } = useBackend();
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState(false);
  // What the status region says of the browser's last answer
  const [said, setSaid] = useState('');
  // The browser said yes, and the status read again doesn't show it yet
  const [kept, setKept] = useState(false);
  const persistedLine = useRef<HTMLParagraphElement>(null);
  const persisted = data?.persisted;
  const keeps = t('The browser keeps its copy when storage is low.');
  const refusal = t(
    'The browser refused. Install the app, or in Safari add it to the Dock or Home Screen, then ask again.'
  );

  const ask = async () => {
    setAsking(true);
    // Emptied first, so the same answer to another press is said again
    setSaid('');
    try {
      const yes = await askToKeep(storage!, queryClient);
      setRefused(!yes);
      if (yes) setKept(true);
      else setSaid(refusal);
    } finally {
      setAsking(false);
    }
  };

  // Once the line says so, the button having gone with the focus on it
  useEffect(() => {
    if (!kept || !persisted) return;
    setKept(false);
    const active = document.activeElement;
    if ((active === null || active === document.body) && persistedLine.current) {
      persistedLine.current.focus();
    } else {
      setSaid(keeps);
    }
  }, [kept, persisted, keeps]);

  if (!data) return null;
  return (
    <SettingsGroup>
      <Stack gap={4} align="flex-start">
        <Text size="sm" fw={500}>
          {t('Space used')}
        </Text>
        <Text size="xs" c="dimmed" data-testid="storage-usage">
          {sizesOf(data)}
        </Text>
        <Group gap="xs">
          <Text
            ref={persistedLine}
            tabIndex={-1}
            size="xs"
            c="dimmed"
            data-testid="storage-persisted"
          >
            {data.persisted
              ? keeps
              : t('The browser may clear its copy when storage is low.')}
          </Text>
          {!data.persisted && (
            <CardButton loading={asking} onClick={() => void ask()}>
              {t('Ask the browser')}
            </CardButton>
          )}
        </Group>
        {refused && !data.persisted && (
          <Text size="xs" c="dimmed" data-testid="storage-refused">
            {refusal}
          </Text>
        )}
        <VisuallyHidden role="status" data-testid="storage-answer">
          {said}
        </VisuallyHidden>
      </Stack>
    </SettingsGroup>
  );
}

// An installed package in the Widgets section's list, with Remove.
import { useEffect, useRef } from 'react';
import { Button, Group, Paper, Stack, Text } from '@mantine/core';
import type { InstalledWidget } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import { useBusyFocus } from '../../../../core/hooks/useBusyFocus.ts';
import { useWidgetSources } from '../useWidgetSources.ts';
import { PackageDetails } from './PackageDetails.tsx';
import { RemoveConfirm } from './RemoveConfirm.tsx';
import { useRemoveInPlace } from './useRemoveInPlace.ts';

/**
 * A package installed: its widget, licence, repository, file and hash, and Remove, which asks first
 * in place, since a modal would open under the Settings dialog. One that goes with others says so
 * as the edition's shell slot does. The question takes Remove's place, and Remove takes it back, so
 * the focus goes with them rather than falling to the page with the one that leaves. `onRemove`
 * says that the user confirmed, before the package goes.
 */
export function InstalledPackage({
  widget,
  onRemove,
}: {
  widget: InstalledWidget;
  onRemove?: () => void;
}) {
  const { record } = widget;
  const removal = useWidgetSources().removal(record);
  const { removing, confirming, failed, ask, cancel, confirm } =
    useRemoveInPlace(record.name);
  // Where removing fails, Remove takes back the focus the browser took from it while it was busy
  const removeRef = useBusyFocus(removing);
  const cancelRef = useRef<HTMLButtonElement>(null);
  // Whether the focus follows the question in or out, as one of its buttons or Remove was pressed
  const follow = useRef(false);
  const press = (action: () => void) => () => {
    follow.current = true;
    action();
  };
  useEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    (confirming ? cancelRef : removeRef).current?.focus();
  }, [confirming, removeRef]);

  return (
    <Paper withBorder p="xs" data-testid="installed-widget">
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <Stack gap={2}>
          <PackageDetails widget={widget} />
          {failed !== undefined && (
            <Text size="xs" c="red">
              {t("Couldn't remove it: {error}", { error: failed })}
            </Text>
          )}
        </Stack>
        {!confirming && (
          <Button
            variant="subtle"
            color="red"
            size="xs"
            loading={removing}
            data-testid="remove-widget"
            ref={removeRef}
            onClick={press(ask)}
          >
            {t('Remove')}
          </Button>
        )}
      </Group>
      {confirming && (
        <RemoveConfirm
          name={record.name}
          removal={removal}
          onCancel={press(cancel)}
          onConfirm={press(() => {
            onRemove?.();
            confirm();
          })}
          cancelRef={cancelRef}
        />
      )}
    </Paper>
  );
}

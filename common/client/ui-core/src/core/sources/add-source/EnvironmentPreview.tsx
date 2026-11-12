// Add a source's preview step, where the source's environment differs from the workspace's: how
// it differs, the update the backend proposes, and adding the source as it is. Where the
// workspace declares its own packages in a pyenv.json, it offers to add each package the source's
// library declares and the workspace's doesn't, each kept by default and added with the source. It
// replaces the form, whose Add source button the user pressed, so it takes the focus as it shows.
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Group,
  ScrollArea,
  Stack,
  Text,
} from '@mantine/core';
import type { SourcePreview } from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';

import { useBusyFocus } from '../../hooks/useBusyFocus.ts';
import { differenceLines, fixLine } from './difference-lines.ts';

/**
 * Where a source's environment differs from the workspace's, as its preview found it, with the
 * update the backend proposes, the packages it offers the workspace's pyenv.json, and adding it as
 * it is. `confirm` gets the packages the user kept.
 */
export function EnvironmentPreview({
  preview,
  adding,
  back,
  confirm,
}: {
  preview: SourcePreview;
  adding: boolean;
  back: () => void;
  confirm: (update: boolean, addPackages: string[]) => void;
}) {
  const { update } = preview;
  const fixes = preview.fixes ?? [];
  const differs = preview.differences.length > 0;
  const [kept, setKept] = useState<string[]>(() =>
    fixes.map(({ package: name }) => name)
  );
  const title = differs
    ? t("Its environment differs from the workspace's")
    : t("Its library declares packages this workspace's pyenv.json lacks");
  const step = useRef<HTMLDivElement>(null);
  useEffect(() => {
    step.current?.focus({ preventScroll: true });
  }, []);
  // The button pressed takes back the focus the browser takes from it while it adds, where adding fails
  const buttons = useBusyFocus<HTMLDivElement>(adding);
  return (
    <Stack
      ref={step}
      gap="xs"
      role="group"
      aria-label={title}
      tabIndex={-1}
      data-testid="source-preview"
    >
      {differs && (
        <Alert color="yellow" title={title}>
          <ScrollArea.Autosize mah={240} type="auto">
            <Stack gap={4}>
              {differenceLines(preview.differences).map((line) => (
                <Text size="sm" key={line} data-testid="source-difference">
                  {line}
                </Text>
              ))}
            </Stack>
          </ScrollArea.Autosize>
        </Alert>
      )}
      {fixes.length > 0 && (
        <Checkbox.Group
          value={kept}
          onChange={setKept}
          label={
            differs
              ? t(
                  "Its library declares packages this workspace's pyenv.json lacks"
                )
              : undefined
          }
          data-testid="source-fixes"
        >
          <Stack gap={4} mt={differs ? 4 : 0}>
            {fixes.map((fix) => (
              <Checkbox
                key={fix.package}
                value={fix.package}
                label={fixLine(fix)}
                disabled={adding}
                data-testid="source-fix"
              />
            ))}
          </Stack>
        </Checkbox.Group>
      )}
      {update !== undefined && (
        <Text size="xs" data-testid="source-update-text">
          {t(
            'Updating the workspace to {release} checks each of your dagboards on it first, and moves the workspace only once you confirm.',
            { release: update }
          )}
        </Text>
      )}
      {differs && (
        <Text size="xs" c="dimmed" data-testid="source-anyway-text">
          {t(
            'Added as it is, its Logic Bricks may fail, or give other results than where it was made.'
          )}
        </Text>
      )}
      <Group ref={buttons} justify="flex-end">
        <Button
          variant="default"
          onClick={back}
          disabled={adding}
          data-testid="source-preview-back"
        >
          {t('Back')}
        </Button>
        <Button
          variant={update === undefined ? 'filled' : 'default'}
          color={update === undefined && differs ? 'yellow' : undefined}
          onClick={() => confirm(false, kept)}
          loading={adding}
          data-testid="source-add-anyway"
        >
          {differs ? t('Add anyway') : t('Add source')}
        </Button>
        {update !== undefined && (
          <Button
            onClick={() => confirm(true, kept)}
            loading={adding}
            data-testid="source-add-update"
          >
            {t('Add and update to {release}', { release: update })}
          </Button>
        )}
      </Group>
    </Stack>
  );
}

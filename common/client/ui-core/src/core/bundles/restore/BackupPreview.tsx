// The preview step of Restore from a backup. A bundle in a newer format than the app reads is
// refused, and so is a bundle that isn't a backup of the user's workspace: dagboards from outside
// open only from a place with a URI, a repo or a folder, which Import from a repo or folder reads.
// A backup shows what it holds, what the app lacks to run it, and keep or replace for what the
// workspace already has, above the import's button.
import { Alert, Button, Group, Stack, Text } from '@mantine/core';
import type { BundleConflicts, BundlePreview } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import { BundleContents } from '../BundleContents.tsx';
import { hasExisting } from '../bundle-preview.ts';
import { ConflictsChoice } from '../ConflictsChoice.tsx';
import { useBusyFocus } from '../../hooks/useBusyFocus.ts';
import { Missing } from '../Missing.tsx';
import { BundlePicker } from './BundlePicker.tsx';
import type { PreviewStep } from './restore-step.ts';

type OnPick = (file: File | null) => void;

/** The preview step, as the bundle's format and kind decide. */
export function BackupPreview({
  step,
  conflicts,
  onConflicts,
  onPick,
  onImport,
  onAddSource,
}: {
  step: PreviewStep;
  conflicts: BundleConflicts;
  onConflicts: (conflicts: BundleConflicts) => void;
  onPick: OnPick;
  onImport: () => void;
  /** Opens Import from a repo or folder, on a backend with sources. */
  onAddSource?: () => void;
}) {
  const { preview, picked } = step;
  // Where the import fails, the preview stays to say why, and Import takes back the focus
  const importRef = useBusyFocus(step.importing === true);
  if (!preview.readable) {
    return <NewerBackup name={picked.name} preview={preview} onPick={onPick} />;
  }
  if (!preview.backup) {
    return (
      <OutsideBundle
        name={picked.name}
        onPick={onPick}
        onAddSource={onAddSource}
      />
    );
  }
  return (
    <Stack>
      {step.note && <Alert color="blue">{step.note}</Alert>}
      <Text size="sm">{t('{name} holds:', { name: picked.name })}</Text>
      <BundleContents preview={preview} />
      <Missing
        runtimes={preview.missingRuntimes}
        bricks={preview.missingBricks}
        when="would"
      />
      {hasExisting(preview) && (
        <ConflictsChoice value={conflicts} onChange={onConflicts} />
      )}
      {step.failed && (
        <Alert color="red" title={t('The import failed')}>
          {step.failed}
        </Alert>
      )}
      <Group justify="flex-end">
        <BundlePicker
          label={t('Choose another file')}
          onPick={onPick}
          disabled={step.importing}
        />
        <Button ref={importRef} loading={step.importing} onClick={onImport}>
          {t('Import')}
        </Button>
      </Group>
    </Stack>
  );
}

/** A backup in a format newer than the app reads. */
function NewerBackup({
  name,
  preview,
  onPick,
}: {
  name: string;
  preview: BundlePreview;
  onPick: OnPick;
}) {
  return (
    <Stack>
      <Alert color="yellow" title={t('This backup is newer than this app')}>
        {t(
          '{name} has backup format {format}, from {build}, which is newer than this app reads. Open it in an updated app.',
          {
            name,
            format: String(preview.formatVersion),
            build: [preview.edition, preview.build].filter(Boolean).join(' '),
          }
        )}
      </Alert>
      <Group justify="flex-end">
        <BundlePicker label={t('Choose another file')} onPick={onPick} />
      </Group>
    </Stack>
  );
}

/** A bundle that isn't a backup of the user's workspace, which opens from a source instead. */
function OutsideBundle({
  name,
  onPick,
  onAddSource,
}: {
  name: string;
  onPick: OnPick;
  onAddSource?: () => void;
}) {
  return (
    <Stack>
      <Alert
        color="yellow"
        title={t("This file isn't a backup of your workspace")}
        data-testid="bundle-outside"
      >
        {t(
          "{name} isn't a backup that Export workspace wrote, so it isn't restored. Dagboards and Logic Bricks from somewhere else open from a repo on GitHub or GitLab, or a folder, where they can be traced back to: add one as a source.",
          { name }
        )}
      </Alert>
      <Group justify="flex-end">
        <BundlePicker label={t('Choose another file')} onPick={onPick} />
        {onAddSource && (
          <Button onClick={onAddSource}>
            {t('Import from a repo or folder…')}
          </Button>
        )}
      </Group>
    </Stack>
  );
}

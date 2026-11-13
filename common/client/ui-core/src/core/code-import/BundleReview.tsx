// The review of a conversion's bundle, on a backend with bundles: the report above its bundle's
// preview, what it holds and what of it the workspace has, with keep or replace. Import saves the dagboard.
import { Alert, Button, Group, Stack, Text } from '@mantine/core';
import type { BundleConflicts } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import { BundleContents } from '../bundles/BundleContents.tsx';
import { hasExisting } from '../bundles/bundle-preview.ts';
import { ConflictsChoice } from '../bundles/ConflictsChoice.tsx';
import { Missing } from '../bundles/Missing.tsx';
import { useBusyFocus } from '../hooks/useBusyFocus.ts';
import { ConversionReport } from './ConversionReport.tsx';
import type { ReviewStep } from './convert-step.ts';

export function BundleReview({
  step,
  sheet,
  conflicts,
  onConflicts,
  onStartOver,
  onImport,
}: {
  step: ReviewStep;
  /** Whether the code was a workbook or a CSV file. */
  sheet: boolean;
  conflicts: BundleConflicts;
  onConflicts: (conflicts: BundleConflicts) => void;
  onStartOver: () => void;
  onImport: () => void;
}) {
  const { report, preview } = step;
  // Where the import fails, the review stays to say why, and Import takes back the focus
  const importRef = useBusyFocus(step.importing === true);
  return (
    <Stack>
      {step.note && <Alert color="blue">{step.note}</Alert>}
      <ConversionReport
        report={report}
        source={step.source}
        sheet={sheet}
        lacking="browser"
      />
      <Text size="sm">{t('Importing it saves:')}</Text>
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
        <Button
          variant="default"
          onClick={onStartOver}
          disabled={step.importing}
        >
          {t('Start over')}
        </Button>
        <Button
          ref={importRef}
          loading={step.importing}
          onClick={onImport}
          data-step-action
        >
          {t('Import')}
        </Button>
      </Group>
    </Stack>
  );
}

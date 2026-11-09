import { useId, useState } from 'react';
import {
  Button,
  Group,
  Input,
  NativeSelect,
  SegmentedControl,
  Stack,
  Text,
} from '@mantine/core';
import {
  REPORT_ORIENTATIONS,
  type ReportModeOrientation,
  type ReportModePaperSize,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import { t } from '@microquant/model/core/i18n/locale';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import type { ScreenPrintRequest } from '../components/print-mode/hooks/useScreenPrint.ts';
import {
  localePaper,
  paperLabel,
  reportLocale,
  SCREEN_PRINT_PAPERS,
} from '../components/print-mode/utils/report-page.ts';

const PAPERS = Object.keys(SCREEN_PRINT_PAPERS).map((value) => ({
  value,
  label: paperLabel(value),
}));

// A field of the Paper and Orientation row, which grows from its own width
const FIELD = { flex: '1 1 auto' };

/**
 * The Share dialog's PDF tab: a PDF of the dagboard as the screen shows it, on the
 * paper and in the orientation picked here, the locale's paper in landscape at first, which
 * `onSave` asks for; `onReport`, which lays the dagboard out as its report and prints that; or
 * `onEditReport`, which opens the report's layout to edit, its Page Setup included, where edit
 * mode can be turned on.
 */
export function PdfDialog({
  onSave,
  onReport,
  onEditReport,
}: {
  onSave: (request: ScreenPrintRequest) => void;
  onReport: () => void;
  onEditReport?: () => void;
}) {
  const [paper, setPaper] = useState<ReportModePaperSize>(() =>
    localePaper(reportLocale())
  );
  const [orientation, setOrientation] =
    useState<ReportModeOrientation>('Landscape');
  const orientationId = useId();

  return (
    <Stack data-tour="pdf-dialog">
      <Text size="sm" c="dimmed">
        {t(
          'The PDF shows the dagboard as it is on screen. The paper and orientation are for this PDF only.'
        )}
      </Text>
      {/* Side by side where both fit at their own widths, else one above the other, so the
          orientations' labels are never cut, as on a phone or in a language with long words */}
      <Group align="flex-end">
        <NativeSelect
          style={FIELD}
          label={t('Paper')}
          data={PAPERS}
          value={paper}
          onChange={(event) =>
            setPaper(event.currentTarget.value as ReportModePaperSize)
          }
          data-tour="pdf-dialog-paper"
        />
        <Input.Wrapper
          id={orientationId}
          style={FIELD}
          label={t('Orientation')}
        >
          <SegmentedControl
            // Named by the wrapper's label, whose for= names no element of it
            aria-labelledby={`${orientationId}-label`}
            fullWidth
            data={[...REPORT_ORIENTATIONS].reverse().map((value) => ({
              value,
              label:
                value === 'Landscape' ? t('Landscape') : t('Portrait'),
            }))}
            value={orientation}
            onChange={(value) => setOrientation(value as ReportModeOrientation)}
            data-tour="pdf-dialog-orientation"
          />
        </Input.Wrapper>
      </Group>
      <Group justify="space-between">
        <Group gap="xs">
          <Button
            variant="default"
            onClick={onReport}
            data-tour="pdf-dialog-report"
          >
            {t('Lay out as a report')}
          </Button>
          {onEditReport && (
            <Button
              variant="subtle"
              onClick={onEditReport}
              data-tour="pdf-dialog-edit-report"
            >
              {t('Edit report layout')}
            </Button>
          )}
        </Group>
        <Button
          leftSection={<CustomIcon icon="tabler:file-type-pdf" size="sm" />}
          onClick={() => onSave({ paper, orientation })}
          data-tour="pdf-dialog-save"
        >
          {t('Save as PDF')}
        </Button>
      </Group>
    </Stack>
  );
}

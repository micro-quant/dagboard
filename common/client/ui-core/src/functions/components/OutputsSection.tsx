import { t } from '@microquant/model/core/i18n/locale';
import { Badge, Group, Stack, Tooltip } from '@mantine/core';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';

import { CrashStatus } from '../../core/common/CrashStatus.tsx';
import OutputValueVisualization from './OutputValueVisualization.tsx';

/** What a screen reader says of the outputs, by their names, whose charts couldn't be drawn. */
export function describeChartCrashes(names: string[]): string {
  if (names.length > 1) {
    return t("{count} charts couldn't be drawn: {names}.", {
      count: names.length,
      names: names.join(', '),
    });
  }
  return names[0]
    ? t("Couldn't draw the chart of {name}.", { name: names[0] })
    : t("Couldn't draw the chart.");
}

interface OutputsSectionProps {
  outputs: NamedVariable[];
  results: NamedVariable[];
  isComputing: boolean;
  /** Whether the results came from code that isn't saved. */
  isPreview?: boolean;
}

export const OutputsSection = ({
  outputs,
  results,
  isComputing,
  isPreview = false,
}: OutputsSectionProps) => {
  // ** global state ** //

  // ** local state ** //

  // ** local vars ** //

  // ** handlers ** //
  // The charts' crashes are said once each, in one message for those that crash together
  return (
    <CrashStatus describe={describeChartCrashes} testId="brick-chart-crashes">
      <Stack h="100%">
        {isPreview && (
          <Group justify="flex-end">
            <Tooltip label={t("These results come from the code in the editor, which isn't saved. Save keeps it.")}>
              <Badge size="sm" variant="light" color="orange">
                {t('Preview — not saved')}
              </Badge>
            </Tooltip>
          </Group>
        )}
        {outputs.map((outputNamedValue) => {
          const matchingResult = results.find(
            (result) => result.name == outputNamedValue.name
          );
          return (
            <OutputValueVisualization
              key={outputNamedValue.name}
              outputNamedValue={outputNamedValue}
              resultNamedValue={matchingResult}
              isComputing={isComputing}
            />
          );
        })}
      </Stack>
    </CrashStatus>
  );
};

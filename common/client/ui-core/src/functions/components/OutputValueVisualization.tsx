import { t } from '@microquant/model/core/i18n/locale';
import { memo, Suspense, useEffect, useMemo, useState } from 'react';
import {
  Box,
  Card,
  Center,
  Group,
  Loader,
  Select,
  Skeleton,
  Stack,
  Text,
  Title,
  Tooltip,
} from '@mantine/core';
import type {
  AnyVariable,
  ContainerType,
  NamedVariable,
  VarToProps,
  WidgetConfig,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { cv, INFO_ICON } from '@microquant/ui-kit/core/utils/constants.ts';

import { useCrashReport } from '../../core/common/crash-batch.ts';
import { useShellSlotsIfAny } from '../../core/layouts/main-layout/ShellSlots.tsx';
import { useWidgetRegistry } from '../../dashboards/widgets/widgetRegistry.ts';
import {
  defaultViz,
  GENERIC_SERIES_VIZ_WIDGETS,
  SPECIFIC_COLS_DF_VIZ_WIDGETS,
  SPECIFIC_ID_SERIES_VIZ_WIDGETS,
} from '../utils/output-viz-widgets.ts';
import { VisualizationErrorBoundary } from './VisualizationErrorBoundary.tsx';

interface OutputValueVisualizationProps {
  resultNamedValue: NamedVariable | undefined;
  outputNamedValue: NamedVariable;
  isComputing: boolean;
}

const STATIC_VIZ_CONTAINERS = ['scalar', 'array'];

const OutputValueVisualization = ({
  resultNamedValue,
  outputNamedValue,
  isComputing,
}: OutputValueVisualizationProps) => {
  // ** global state ** //
  // The edition's widget cards, which VisualizationWidget draws on a dagboard
  const { dagboardCards = false } = useShellSlotsIfAny();
  const vizWidgets = useWidgetRegistry()
    .list('visualization')
    .filter(({ config }) => config.inputs.length === 1);

  // ** local state ** //
  const { container, type, name } = outputNamedValue;
  // A screen reader says that its chart couldn't be drawn, by the output's name
  const crash = useCrashReport(name);
  // The type that picks the first visualization: the output's, or its result's when the brick
  // doesn't declare one
  const vizType = type === 'unknown' ? (resultNamedValue?.type ?? type) : type;
  const [outputViz, setOutputViz] = useState<string | null>(
    defaultViz(container, vizType)
  );

  // ** local vars ** //
  const resetKey = useMemo(() => {
    // this is strictly to update the VisualizationErrorBoundary when either of these changes
    return [resultNamedValue, outputViz];
  }, [resultNamedValue, outputViz]);
  // used to hide the output viz when user has changed function's return type, and then saved, but has not ran yet
  const resultIsSameAsCurrentOutput =
    resultNamedValue?.container === outputNamedValue.container &&
    resultNamedValue?.name === outputNamedValue.name &&
    (outputNamedValue.type === 'unknown' ||
      resultNamedValue?.type === outputNamedValue.type);

  const compatibleVizWidgets = vizWidgets.filter(({ config }) => {
    return config.inputs[0]!.container === container;
  });

  const groupedCompatibleVizWidgets = buildCompatibleVizWidgetData({
    container,
    compatibleVizWidgets: compatibleVizWidgets.map(({ config }) => config),
  });

  const selectedViz = compatibleVizWidgets.find(
    ({ config }) => config.subType === outputViz
  );
  const selectedVizConfig = selectedViz?.config;

  const LazyComp = selectedViz?.Component ?? null;

  // Read only where LazyComp is, and so the selected widget's config too
  const componentConfig = selectedVizConfig?.settings.reduce(
    (acc: Record<string, unknown>, setting) => {
      acc[setting.name] = setting.value;
      return acc;
    },
    {}
  ) as VarToProps<AnyVariable[]>;

  // ** effects ** //
  useEffect(() => {
    setOutputViz(defaultViz(container, vizType));
  }, [container, vizType]);

  return (
    <Stack w="100%" h="100%" mih={400} pt="xs">
      <Group justify="space-between" w="100%" px="xs">
        <Group>
          {name && <Title order={4}>{`${name}`}</Title>}

          <Stack gap={4}>
            <Group gap={4}>
              <Text size="xs">{t('Type:')}</Text>

              <Text c="dimmed" size="xs">
                {type}
              </Text>
            </Group>

            <Group gap={4}>
              <Text size="xs">{t('Container:')}</Text>

              <Text c="dimmed" size="xs">
                {container}
              </Text>
            </Group>
          </Stack>
        </Group>

        {STATIC_VIZ_CONTAINERS.includes(container) ||
        LazyComp === null ? null : (
          <Tooltip label={t('Change Viz Brick')}>
            <Select
              // Its name, which the tooltip doesn't give it
              aria-label={t('Change Viz Brick')}
              value={outputViz}
              onChange={(value) => setOutputViz(value)}
              data={groupedCompatibleVizWidgets}
            />
          </Tooltip>
        )}
      </Group>

      {(resultNamedValue?.value !== undefined && resultIsSameAsCurrentOutput) ||
      LazyComp === null ? (
        <Box h="100%" mih={300} w="100%">
          <VisualizationErrorBoundary
            resetKey={resetKey}
            onCatch={crash.crashed}
            onRecover={crash.recovered}
          >
            {LazyComp ? (
              // On the surface a dagboard's widget card gives it, so that the preview looks like
              // what the user gets there
              <Card
                withBorder
                shadow={dagboardCards ? undefined : 'sm'}
                radius={dagboardCards ? 'lg' : 'md'}
                h="100%"
                data-testid="output-viz-card"
              >
                <Suspense
                  fallback={
                    <Center h="100%" w="100%">
                      <Loader />
                    </Center>
                  }
                >
                  <LazyComp
                    inputs={{ '': resultNamedValue!.value }}
                    outputs={{}}
                    settings={componentConfig}
                    onWidgetUpdate={() => {}}
                    label=""
                    disabled={false}
                    required={false}
                  />
                </Suspense>
              </Card>
            ) : (
              <Center h="100px" w="100%">
                <Group wrap="nowrap" justify="center" gap="xs">
                  <CustomIconWrapper icon={INFO_ICON} color={cv.primary} />
                  <Text>{t('No Viz Brick available for this output type.')}</Text>
                </Group>
              </Center>
            )}
          </VisualizationErrorBoundary>
        </Box>
      ) : isComputing ? (
        <Skeleton w="100%" h={300} />
      ) : null}
    </Stack>
  );
};

export default memo(OutputValueVisualization);

/** The Viz Bricks offered for an output, grouped by what they need of it where it's a table or a series */
export function buildCompatibleVizWidgetData({
  container,
  compatibleVizWidgets,
}: {
  container: ContainerType;
  compatibleVizWidgets: WidgetConfig[];
}) {
  switch (container) {
    case 'scalar':
    case 'array':
      return compatibleVizWidgets.map((widgetConfig) => ({
        label: widgetConfig.subType,
        value: widgetConfig.subType!,
      }));
    case 'series':
      return compatibleVizWidgets.reduce(
        (
          acc: [
            {
              group: string;
              items: { label: string; value: string }[];
            },
            {
              group: string;
              items: { label: string; value: string }[];
            },
            {
              group: string;
              items: { label: string; value: string }[];
            },
          ],
          widgetConfig
        ) => {
          if (SPECIFIC_ID_SERIES_VIZ_WIDGETS.includes(widgetConfig.subType!)) {
            acc[1].items.push({
              label: widgetConfig.subType,
              value: widgetConfig.subType!,
            });
          } else if (
            GENERIC_SERIES_VIZ_WIDGETS.includes(widgetConfig.subType!)
          ) {
            acc[2].items.push({
              label: widgetConfig.subType,
              value: widgetConfig.subType!,
            });
          } else {
            acc[0].items.push({
              label: widgetConfig.subType,
              value: widgetConfig.subType!,
            });
          }

          return acc;
        },
        [
          {
            group: t('Any series'),
            items: [],
          },
          {
            // The charts that read their series from ids in a set format, such as a ticker's
            group: t('Needs specific ids'),
            items: [],
          },
          {
            // The charts that need x and y index levels
            group: t('Needs specific index levels'),
            items: [],
          },
        ]
      );
    case 'dataframe':
      return compatibleVizWidgets.reduce(
        (
          acc: [
            {
              group: string;
              items: { label: string; value: string }[];
            },
            {
              group: string;
              items: { label: string; value: string }[];
            },
          ],
          widgetConfig
        ) => {
          if (SPECIFIC_COLS_DF_VIZ_WIDGETS.includes(widgetConfig.subType!)) {
            acc[1].items.push({
              label: widgetConfig.subType,
              value: widgetConfig.subType!,
            });
          } else {
            acc[0].items.push({
              label: widgetConfig.subType,
              value: widgetConfig.subType!,
            });
          }

          return acc;
        },
        [
          {
            group: t('Any table'),
            items: [],
          },
          {
            // The charts that need index and value columns, in words a user knows
            group: t('Needs specific columns'),
            items: [],
          },
        ]
      );
    case 'multimap':
      return compatibleVizWidgets.map((widgetConfig) => ({
        label: widgetConfig.subType,
        value: widgetConfig.subType!,
      }));
    case 'scalarmap':
      return undefined;
  }
}

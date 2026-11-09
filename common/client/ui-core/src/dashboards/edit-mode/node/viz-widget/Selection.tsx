import { t } from '@microquant/model/core/i18n/locale';
import { useState } from 'react';
import { Box, Container, Grid } from '@mantine/core';
import type {
  NodeType,
  OutputPanel,
  VizWidgetNode,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import CustomTextInput from '@microquant/ui-kit/core/custom/CustomTextInput.tsx';

import { calculateWidgetLayouts } from '../../../utils/layout-util.ts';
import { commonLayout } from '../../../utils/layout-utils.ts';
import { useWidgetRegistry } from '../../../widgets/widgetRegistry.ts';
import { WidgetChoice } from '../../../widgets/WidgetChoice.tsx';
import { AskForWidget } from '../AskForWidget.tsx';
import {
  matchesSearch,
  NoWidgetMatches,
  WidgetSearchStatus,
} from '../WidgetPicker.tsx';

export function VizWidgetSelection({
  onSelect,
  activeOutputPanel,
  nodesById,
}: {
  onSelect: (widgetNode: VizWidgetNode) => void;
  activeOutputPanel: OutputPanel | undefined;
  nodesById: Record<number, NodeType>;
}) {
  // state
  const [search, setSearch] = useState('');
  const vizWidgets = useWidgetRegistry()
    .list('visualization')
    .filter(({ config: widgetConfig }) => matchesSearch(widgetConfig, search));

  return (
    <Container data-tour="output-widget-list">
      <Box mx="xl" my="xs">
        <CustomTextInput
          label={t('Search')}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
          }}
          data-autofocus
        />
      </Box>
      <AskForWidget kind="visualization" />
      <WidgetSearchStatus
        kind="visualization"
        search={search}
        count={vizWidgets.length}
      />
      {vizWidgets.length === 0 && search.trim() !== '' && (
        <NoWidgetMatches kind="visualization" search={search} />
      )}
      {/* Two columns on a phone, so each name fits on its card */}
      <Grid>
        {vizWidgets.map(({ config: widgetConfig, source }) => (
          <Grid.Col span={{ base: 6, sm: 3 }} key={widgetConfig.subType}>
            <WidgetChoice
              name={widgetConfig.subType}
              icon={widgetConfig.icon}
              source={source}
              onPick={() => {
                const layouts = (activeOutputPanel?.vizWidgetIds ?? [])
                  .map((id) => nodesById[id]!)
                  .filter((n) => n.type == 'vizWidget')
                  .map((n) => (n as VizWidgetNode).layouts);
                const layout = calculateWidgetLayouts(
                  layouts,
                  commonLayout(widgetConfig.layout)
                );
                onSelect({
                  inputs: [...widgetConfig.inputs],
                  outputs: [...widgetConfig.outputs],
                  settings: [...widgetConfig.settings],
                  label: '',
                  subType: widgetConfig.subType,
                  type: 'vizWidget',
                  layouts: layout,
                });
              }}
            />
          </Grid.Col>
        ))}
      </Grid>
    </Container>
  );
}

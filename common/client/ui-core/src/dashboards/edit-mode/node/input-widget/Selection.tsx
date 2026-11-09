import { t } from '@microquant/model/core/i18n/locale';
import { useState } from 'react';
import { Box, Container, SimpleGrid } from '@mantine/core';
import type { InputWidgetNode } from '@microquant/model/dashboards/types/DashboardWrapper';
import CustomTextInput from '@microquant/ui-kit/core/custom/CustomTextInput.tsx';

import { useWidgetRegistry } from '../../../widgets/widgetRegistry.ts';
import { WidgetChoice } from '../../../widgets/WidgetChoice.tsx';
import { AskForWidget } from '../AskForWidget.tsx';
import {
  matchesSearch,
  NoWidgetMatches,
  WidgetSearchStatus,
} from '../WidgetPicker.tsx';

export function InputWidgetSelection({
  onSelect,
}: {
  onSelect: (widgetNode: InputWidgetNode) => void;
}) {
  // ** local state ** //
  const [search, setSearch] = useState('');
  const inputWidgets = useWidgetRegistry()
    .list('input')
    .filter(({ config: widgetConfig }) => matchesSearch(widgetConfig, search));

  return (
    <Container data-tour="input-widget-card-list">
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
      <AskForWidget kind="input" />
      <WidgetSearchStatus
        kind="input"
        search={search}
        count={inputWidgets.length}
      />
      {inputWidgets.length === 0 && search.trim() !== '' && (
        <NoWidgetMatches kind="input" search={search} />
      )}
      {/* Two columns on a phone, so each name fits on its card */}
      <SimpleGrid cols={{ base: 2, sm: 4 }}>
        {inputWidgets.map(({ config: widgetConfig, source }) => (
          <WidgetChoice
            key={widgetConfig.subType}
            name={widgetConfig.subType}
            icon={widgetConfig.icon}
            source={source}
            onPick={() => {
              onSelect({
                label: '',
                type: 'inpWidget',
                location: { level: 'dashboard' },
                inputs: widgetConfig.inputs,
                outputs: widgetConfig.outputs,
                settings: widgetConfig.settings,
                subType: widgetConfig.subType,
              } as InputWidgetNode);
            }}
          />
        ))}
      </SimpleGrid>
    </Container>
  );
}

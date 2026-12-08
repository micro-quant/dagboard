import { memo, useMemo } from 'react';
import { Card, Group, Stack } from '@mantine/core';
import type { InputWidgetNode } from '@microquant/model/dashboards/types/DashboardWrapper';

import { useShellSlotsIfAny } from '../../core/layouts/main-layout/ShellSlots.tsx';
import RunIndicator from '../components/run/RunIndicator.tsx';
import { useIsLayoutMode } from '../edit-mode/useIsLayoutMode.ts';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';
import InputWidget from '../widgets/inputs/InputWidget.tsx';
import { useInputWidgetDrop } from '../widgets/inputs/input-widget-drag.ts';
import { DROP_TARGET } from '../drop-target.ts';
import { RunButtons, useInputsRunIndicator } from './RunButtons.tsx';
import { useIsInputPanelShown } from './useIsInputPanelShown.ts';

function InputPanelComponent() {
  const putInputWidgetOnEnd = useDagboardContext((s) => s.putInputWidgetOnEnd);
  const inputWidgetIds = useDagboardContext((s) => s.dashboard.inputWidgetIds);
  const nodesById = useDagboardContext((s) => s.nodesById);
  const isRootDagboard = useDagboardContext((s) => s.isRootDagboard);
  const layoutMode = useIsLayoutMode();
  const isShown = useIsInputPanelShown();
  const hiddenNodeIds = useDagboardContext((s) => s.hiddenNodeIds);
  const isLayoutMode = isRootDagboard && layoutMode;
  const { over, handlers: dropHandlers } = useInputWidgetDrop(isLayoutMode, (widgetId) =>
    putInputWidgetOnEnd(widgetId, { level: 'dashboard' })
  );
  // The inputs' own card, as dagboard.ai's canvas draws it
  const { dagboardCards = false } = useShellSlotsIfAny();
  const runIndicator = useInputsRunIndicator();

  const inputWidgetsById = useMemo(
    () =>
      Object.entries(nodesById)
        .filter(([_, node]) => node.type == 'inpWidget')
        .reduce((m: Record<number, InputWidgetNode>, [nodeId, node]) => {
          m[parseInt(nodeId)] = node as InputWidgetNode; // can cast b/c filter
          return m;
        }, {}),
    [nodesById]
  );

  return !isShown ? null : (
    <Card
      style={over ? DROP_TARGET : undefined}
      shadow={dagboardCards ? undefined : 'sm'}
      radius={dagboardCards ? 'lg' : 'md'}
      pt="10px"
      // input widgets use line-height: 1.55 on font-size: 16px so the labels have a height of 24.8px (4.4px above and 4.4px below)
      // but the labels have 14px heights (2px less than the 16px font-size) so the bottom padding to match the top padding needs 4.4px+2px + <padding-top> = 16.8px
      pb="16.8px"
      mih={90}
      withBorder
      className="display-none-during-browser-print"
      data-tour="dagboard-inputs"
      {...dropHandlers}
    >
      {/* On a phone's screen the run's progress and its Cancel take a line of their own, above
          the fields and Refresh, while a run shows them */}
      <Stack gap="xs">
        {runIndicator === 'own-line' && <RunIndicator ownLine />}
        <Group justify="space-between" wrap="nowrap" align="flex-start">
          {/* Shrinks below its widest field's width, which then wraps its pills or shortens, so
              on a narrow screen Refresh and the fields' own buttons stay inside the card */}
          <Group align="flex-start" miw={0}>
            {inputWidgetIds.length != 0 &&
              inputWidgetIds
                .filter((id) => !hiddenNodeIds.includes(id))
                .map((widgetId) => {
                  const widget = inputWidgetsById[widgetId]!;
                  return (
                    <InputWidget
                      key={widgetId}
                      inputWidget={widget}
                      widgetId={widgetId}
                    />
                  );
                })}
          </Group>
          <RunButtons />
        </Group>
      </Stack>
    </Card>
  );
}

export default memo(InputPanelComponent);

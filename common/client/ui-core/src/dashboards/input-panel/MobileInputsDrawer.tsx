import { useEffect, useMemo } from 'react';
import { Drawer, Group, Stack } from '@mantine/core';
import type { InputWidgetNode } from '@microquant/model/dashboards/types/DashboardWrapper';

import useOverlayStore from '../../core/hooks/useOverlayStore.ts';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';
import InputWidget from '../widgets/inputs/InputWidget.tsx';
import { LiveMark } from './LiveMark.tsx';
import { PauseAutoRefreshButton } from './PauseAutoRefreshButton.tsx';
import { RefreshDagboardButton } from './RefreshDagboardButton.tsx';

// top section is 22px + 16px top-padding + 16px bottom-padding
// bottom section is 16px bottom-padding
// overall it is 70px; but we want to apply an extra 16px bottom padding so we go to 86px
const DRAWER_NON_BODY_HEIGHT = 86;

export default function MobileInputsDrawer() {
  const activeOverlay = useOverlayStore((s) => s.activeOverlay);
  const showInputDrawer =
    activeOverlay?.type == 'mobileMenu' && activeOverlay.showInputs;
  const setActiveOverlay = useOverlayStore((s) => s.setActiveOverlay);
  const nodesById = useDagboardContext((s) => s.nodesById);
  const inputWidgetIds = useDagboardContext((s) => s.dashboard.inputWidgetIds);
  const hiddenNodeIds = useDagboardContext((s) => s.hiddenNodeIds);
  const inputWidgets = useMemo(
    () =>
      inputWidgetIds
        .filter((id) => !hiddenNodeIds.includes(id))
        .map((id) => ({
          id,
          widget: nodesById[id]! as InputWidgetNode,
        })),
    [inputWidgetIds, nodesById, hiddenNodeIds]
  );
  const close = () => setActiveOverlay(null);
  // The header shows its button while a drawer is on the page, whatever the page's path. A drawer
  // that goes while it's open, as a phone turned sideways shows the inputs in their panel, closes,
  // so that it doesn't open again by itself when the phone turns back
  useEffect(() => {
    const count = (by: number) =>
      useOverlayStore.setState((s) => ({ inputsDrawers: s.inputsDrawers + by }));
    count(1);
    return () => {
      count(-1);
      const { activeOverlay } = useOverlayStore.getState();
      if (activeOverlay?.type == 'mobileMenu' && activeOverlay.showInputs)
        useOverlayStore.getState().setActiveOverlay(null);
    };
  }, []);

  return (
    <Drawer
      title={
        <Group gap="xs" wrap="nowrap">
          <RefreshDagboardButton />
          <PauseAutoRefreshButton />
          <LiveMark />
        </Group>
      }
      opened={showInputDrawer}
      onClose={() => close()}
      position="right"
      size="xs"
      closeButtonProps={{ size: 'md' }}
    >
      <Stack h={`calc(100vh - ${DRAWER_NON_BODY_HEIGHT}px)`}>
        {inputWidgets.length != 0 &&
          inputWidgets.map((inpWidget) => {
            const widgetId = inpWidget.id!;
            return (
              <InputWidget
                key={widgetId}
                widgetId={widgetId}
                inputWidget={inpWidget.widget}
              />
            );
          })}
      </Stack>
    </Drawer>
  );
}

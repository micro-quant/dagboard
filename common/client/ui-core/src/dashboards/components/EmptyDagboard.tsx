import { t } from '@microquant/model/core/i18n/locale';
import { memo } from 'react';
import { Button, Group, Stack, Text } from '@mantine/core';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import {
  ASSISTANT_ICON,
  EDIT_ICON,
} from '@microquant/ui-kit/core/utils/constants.ts';

import {
  useHasAssistant,
  useOpenAssistant,
} from '../../core/ai-assistant/hooks/useAskAssistant.ts';
import useLayoutStore from '../../core/hooks/useLayoutStore.ts';
import { useEditOffered } from '../edit-mode/edit-offered.ts';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';
import { useIsToolbarShown } from '../toolbar/useIsToolbarShown.ts';

/**
 * Whether the dagboard says what to do first in the tab at `tabIndex`: a dagboard with nothing in
 * it, beside the toolbar, in its first tab's first panel, whose end then has no + of its own, so
 * the page has one.
 */
export function useIsEmptyDagboard(tabIndex: number): boolean {
  const isToolbarShown = useIsToolbarShown();
  const empty = useDagboardContext(
    (s) => Object.keys(s.nodesById).length === 0
  );
  return isToolbarShown && tabIndex === 0 && empty;
}

/**
 * An empty dagboard's state in its grid, as a new one from DIY from scratch opens: what to
 * do first, and Ask the assistant, which opens its panel, in an edition that has an assistant of
 * its own. While Edit is on, it points at the page's one +, at the dagboard's corner,
 * which has a callout of its own; while it's off, there's no +, so it offers Edit, which
 * turns it on as the toolbar's does. A phone's screen has no edit mode, so there it says to
 * open the dagboard on a larger screen.
 */
function EmptyDagboard() {
  // ** global state ** //
  const openAssistant = useOpenAssistant();
  const hasAssistant = useHasAssistant();
  const isEditing = useLayoutStore(
    (state) => state.dashboardEditMode !== undefined
  );
  const graphShown = useLayoutStore((state) => state.dashboardGraphShown);
  const editOffered = useEditOffered();
  const setDashboardEditMode = useLayoutStore(
    (state) => state.setDashboardEditMode
  );

  // ** local vars ** //
  const text = isEditing
    ? hasAssistant
      ? t('Start with the + Add button at the bottom right, or ask the assistant')
      : t('Start with the + Add button at the bottom right')
    : editOffered
      ? t('This dagboard is empty. Turn on Edit to add bricks')
      : t('This dagboard is empty. Open it on a larger screen to add bricks');

  return (
    <Stack
      align="center"
      justify="center"
      gap="md"
      mih={280}
      mx="12px"
      my="xs"
      p="xl"
      className="display-none-during-browser-print"
      data-tour="dagboard-empty"
      style={{
        border: '1.5px dashed var(--mantine-color-default-border)',
        borderRadius: 'var(--mantine-radius-lg)',
      }}
    >
      <Text ta="center" fw={500}>
        {text}
      </Text>
      <Group justify="center" gap="sm">
        {!isEditing && editOffered && (
          <Button
            leftSection={<CustomIcon icon={EDIT_ICON} size="sm" />}
            onClick={() =>
              setDashboardEditMode(graphShown ? 'graph' : 'layout')
            }
            data-tour="dagboard-empty-edit"
          >
            {t('Edit')}
          </Button>
        )}
        {hasAssistant && (
          <Button
            variant="default"
            leftSection={<CustomIcon icon={ASSISTANT_ICON} size="sm" />}
            onClick={openAssistant}
            data-tour="dagboard-empty-assistant"
          >
            {t('Ask the assistant')}
          </Button>
        )}
      </Group>
    </Stack>
  );
}

export default memo(EmptyDagboard);

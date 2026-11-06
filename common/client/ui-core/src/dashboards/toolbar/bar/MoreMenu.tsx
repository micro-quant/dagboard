import { t } from '@microquant/model/core/i18n/locale';
import { useMemo, useRef } from 'react';
import { Menu, Text } from '@mantine/core';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import {
  ASSISTANT_ICON,
  DELETE_ICON,
  RESET_ICON,
} from '@microquant/ui-kit/core/utils/constants.ts';

import {
  useAssistantReady,
  useHasAssistant,
  useOpenAssistant,
} from '../../../core/ai-assistant/hooks/useAskAssistant.ts';
import { focusTargetOnItem } from '../../../core/utils/menu-focus.ts';
import {
  useShellSlotsIfAny,
  type ButtonMenuItem,
  type OpenDagboard,
} from '../../../core/layouts/main-layout/ShellSlots.tsx';
import { useTipsStore } from '../../../core/tips/useTipsStore.ts';
import { useDagboardMenuStore } from '../../edit-mode/dagboard-menu.ts';
import { useSaveDashboard } from '../../edit-mode/dashboard/useSaveDashboard.tsx';
import { useDagboardSettings } from '../../input-panel/useDagboardSettings.tsx';
import { useDagboardContext } from '../../providers/DagboardProvider/DagboardProvider.tsx';
import { ToolbarButton } from '../ToolbarButton.tsx';
import type { FullScreenButton } from './full-screen.ts';

const NO_ITEMS: ButtonMenuItem[] = [];
const useNoItems = () => NO_ITEMS;

/**
 * The toolbar's ⋯, the dagboard's own menu, where the main menu's entries for it went once the
 * navbar was the one menu: Explain this dagboard, with the assistant's robot, as each way to
 * the assistant has, where the edition has an assistant, whose panel opens on what it needs
 * first, such as the key's form; Dagboard settings, which a ⋯ beside the inputs' Refresh opened;
 * Duplicate dagboard, once it's saved, and the edition's items for it,
 * such as Start over for a sample; and Reset and Delete dagboard, which its page gives. On a narrow screen,
 * `fullScreen`, the toolbar's Full screen, comes first.
 */
export function MoreMenu({
  saved,
  fullScreen,
}: {
  saved: boolean;
  fullScreen?: FullScreenButton & { onClick: () => void };
}) {
  // ** global state ** //
  // Only while a dagboard is open, whose page gives it
  const explainDagboard = useTipsStore((state) => state.explainDagboard);
  const hasAssistant = useHasAssistant();
  const assistantReady = useAssistantReady();
  const openAssistant = useOpenAssistant();
  const dagboardMenu = useDagboardMenuStore((state) => state.menu);
  const duplicate = useSaveDashboard({ copy: true });
  const { useDagboardItems = useNoItems } = useShellSlotsIfAny();
  const org = useDagboardContext((s) => s.dashboard.org);
  const bucket = useDagboardContext((s) => s.dashboard.bucket);
  const id = useDagboardContext((s) => s.dashboard.id);
  const tags = useDagboardContext((s) => s.dashboard.tags);
  const discardChanges = useDagboardContext((s) => s.discardChanges);
  const open: OpenDagboard | undefined = useMemo(
    () => (saved ? { org, bucket, id, tags, discardChanges } : undefined),
    [saved, org, bucket, id, tags, discardChanges]
  );
  const items = useDagboardItems(open);
  const openDagboardSettings = useDagboardSettings();
  // More, which a dialog opened from the menu gives the focus back to
  const moreRef = useRef<HTMLButtonElement>(null);

  // ** local vars ** //
  const explains = explainDagboard !== undefined && hasAssistant;

  return (
    <Menu position="bottom-end" shadow="md">
      <Menu.Target>
        <ToolbarButton
          ref={moreRef}
          label={t('More')}
          icon="tabler:dots"
          tourId="dagboard-toolbar-more"
        />
      </Menu.Target>
      <Menu.Dropdown
        data-tour="dagboard-toolbar-more-menu"
        miw={220}
        onClickCapture={focusTargetOnItem(moreRef)}
      >
        {fullScreen && (
          <>
            <Menu.Item
              leftSection={<CustomIcon icon={fullScreen.icon} size="sm" />}
              onClick={fullScreen.onClick}
              data-tour="dagboard-more-full-screen"
            >
              {fullScreen.label}
            </Menu.Item>
            <Menu.Divider />
          </>
        )}
        {explains && (
          <Menu.Item
            leftSection={<CustomIcon icon={ASSISTANT_ICON} size="sm" />}
            onClick={assistantReady ? explainDagboard : openAssistant}
            data-tour="dagboard-more-explain"
          >
            {t('Explain this dagboard')}
            {!assistantReady && (
              <Text size="xs" c="dimmed" maw={240}>
                {t('With an AI key, the assistant explains what it does and how to use its inputs.')}
              </Text>
            )}
          </Menu.Item>
        )}
        <Menu.Item
          leftSection={<CustomIcon icon="tabler:settings" size="sm" />}
          onClick={openDagboardSettings}
          data-tour="dagboard-more-settings"
        >
          {t('Dagboard settings…')}
        </Menu.Item>
        {saved && (
          <Menu.Item
            leftSection={<CustomIcon icon="tabler:copy" size="sm" />}
            onClick={duplicate}
            data-tour="dagboard-more-duplicate"
          >
            {t('Duplicate dagboard')}
          </Menu.Item>
        )}
        {saved &&
          items.map((item) => (
            <Menu.Item
              key={item.title}
              leftSection={<CustomIcon icon={item.icon} size="sm" />}
              onClick={item.onClick}
              disabled={item.disabled}
              data-tour={item.tourId}
            >
              {item.title}
              {item.description !== undefined && (
                <Text size="xs" c="dimmed" maw={240}>
                  {item.description}
                </Text>
              )}
            </Menu.Item>
          ))}
        {dagboardMenu && <Menu.Divider />}
        {dagboardMenu && (
          <Menu.Item
            leftSection={<CustomIcon icon={RESET_ICON} size="sm" />}
            onClick={() => dagboardMenu.reset?.()}
            disabled={dagboardMenu.reset === undefined}
            data-tour="dagboard-more-reset"
          >
            {t('Reset dagboard')}
          </Menu.Item>
        )}
        {dagboardMenu?.remove && (
          <Menu.Item
            color="red"
            // The theme's red text, which passes AA, where the item's own is red.6
            c="var(--mantine-color-red-text)"
            leftSection={<CustomIcon icon={DELETE_ICON} size="sm" />}
            onClick={dagboardMenu.remove}
            data-tour="dagboard-more-delete"
          >
            {t('Delete dagboard')}
          </Menu.Item>
        )}
      </Menu.Dropdown>
    </Menu>
  );
}

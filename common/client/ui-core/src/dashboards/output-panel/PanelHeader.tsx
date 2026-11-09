import { t } from '@microquant/model/core/i18n/locale';
import { useRef } from 'react';
import { ActionIcon, Group, Menu, Text } from '@mantine/core';
import { createStyles } from '@mantine/emotion';
import { modals, openContextModal } from '@mantine/modals';
import type { OutputPanel } from '@microquant/model/dashboards/types/DashboardWrapper';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import { focusTargetOnItem } from '../../core/utils/menu-focus.ts';
import { keepFocusAfterRemoving } from '../edit-mode/removal-focus.ts';
import { useLastingFocusChecks } from '../../core/utils/menu-focus.ts';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';
import { bricksPlacedIn } from '../providers/DagboardProvider/utils/dagboard-layout.ts';
import { OutputPanelEditSettingsForm } from './OutputPanelEditSettingsForm.tsx';

const useStyles = createStyles(() => ({
  editOptions: {
    cursor: 'pointer !important',
    '& *': {
      cursor: 'pointer !important',
    },
  },
}));

interface PanelHeaderProps {
  outputPanelId: string;
  outputPanel: OutputPanel;
  index: number;
  /** How its chevron and ⋯ menu name the panel */
  panelName: string;
  /** The id of the content that the chevron opens and closes */
  panelContentId: string;
  opened: boolean;
  onToggle: () => void;
  /** Called once the panel's settings are saved, which opens it */
  onSaved: () => void;
  /** A panel drawn as no box of its own, only its title */
  isBare: boolean;
  isLayoutMode: boolean;
}

/** A panel's title, between the chevron that collapses it and, while Edit is on, its ⋯ menu. */
export function PanelHeader({
  outputPanelId,
  outputPanel,
  index,
  panelName,
  panelContentId,
  opened,
  onToggle,
  onSaved,
  isBare,
  isLayoutMode,
}: PanelHeaderProps) {
  return (
    <Group
      justify="space-between"
      wrap={isBare ? 'nowrap' : undefined}
      gap={isBare ? 4 : undefined}
      px={isBare ? 4 : undefined}
    >
      <ActionIcon
        onClick={onToggle}
        style={{
          visibility: outputPanel.collapsible ? 'visible' : 'hidden',
          // A bare panel's title starts at its left, unless it collapses
          display: isBare && !outputPanel.collapsible ? 'none' : undefined,
        }}
        className="visibility-hidden-during-browser-print"
        // Says what a click does, on which panel, and whether it's open
        aria-label={
          opened
            ? t('Collapse {name}', { name: panelName })
            : t('Expand {name}', { name: panelName })
        }
        aria-expanded={opened}
        aria-controls={panelContentId}
      >
        <CustomIcon
          icon="tabler:chevron-down"
          style={{
            transform: opened ? 'rotate(180deg)' : 'rotate(360deg)',
            transitionDuration: '0.4s',
          }}
        />
      </ActionIcon>
      {isBare ? (
        <Text fw={600} truncate="end" style={{ flex: '1 1 0' }}>
          {outputPanel.title}
        </Text>
      ) : (
        <Text sx={{ textAlign: 'center' }}>{outputPanel.title}</Text>
      )}

      <PanelMenu
        outputPanelId={outputPanelId}
        outputPanel={outputPanel}
        index={index}
        panelName={panelName}
        visible={isLayoutMode}
        onSaved={onSaved}
      />
    </Group>
  );
}

/** A panel's ⋯ menu, which edits or deletes it. Hidden, it still takes its place. */
function PanelMenu({
  outputPanelId,
  outputPanel,
  index,
  panelName,
  visible,
  onSaved,
}: Pick<
  PanelHeaderProps,
  'outputPanelId' | 'outputPanel' | 'index' | 'panelName' | 'onSaved'
> & { visible: boolean }) {
  const { classes } = useStyles();
  const updatePanel = useDagboardContext((s) => s.updatePanel);
  const deletePanel = useDagboardContext((s) => s.deletePanel);
  // The bricks that go with it, inputs as well as charts
  const bricksInPanel = useDagboardContext(
    (s) => bricksPlacedIn(s, [outputPanelId]).length
  );
  // The ⋯, which the dialogs its items open give the focus back to
  const targetRef = useRef<HTMLButtonElement>(null);
  const keepFocus = useLastingFocusChecks();

  const openEditPanelModal = () => {
    modals.open({
      title: t('Edit panel'),
      children: (
        <OutputPanelEditSettingsForm
          onSave={(title, collapsible) => {
            onSaved();
            updatePanel(outputPanelId, { title, collapsible });
            modals.closeAll();
          }}
          outputPanel={outputPanel}
        />
      ),
    });
  };

  const openDeletionModal = () => {
    openContextModal({
      modal: 'DeletionModal',
      title: t('Delete panel'),
      innerProps: {
        message:
          bricksInPanel > 0
            ? t('{count, plural, one {This will delete the dagboard panel and the brick in it.} other {This will delete the dagboard panel and the # bricks in it.}}', { count: bricksInPanel })
            : t('This will delete the dagboard panel and all its contents.'),
        subtitle: t("This can't be undone"),
        confirmButtonText: t('Delete'),
        confirmInputText: outputPanel.title || 'DELETE',
        onDelete: () => {
          // The ⋯ goes with the panel, so the focus moves on to the next panel's or widget's control
          keepFocus(() => keepFocusAfterRemoving(targetRef.current));
          deletePanel(outputPanelId);
        },
      },
    });
  };

  return (
    <Menu shadow="md" width={200}>
      <Menu.Target>
        <ActionIcon
          ref={targetRef}
          data-tour={`output-panel-${index}-options-button`}
          className={classes.editOptions}
          style={{
            visibility: visible ? 'visible' : 'hidden',
          }}
          aria-label={t('Actions for {name}', { name: panelName })}
          data-item-control
        >
          <CustomIcon icon="tabler:dots-vertical" size="sm" />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown onClickCapture={focusTargetOnItem(targetRef)}>
        <Menu.Label>{t('Panel options')}</Menu.Label>
        <Menu.Item
          data-tour={`output-panel-${index}-options-edit-panel`}
          leftSection={<CustomIcon icon="tabler:edit" size="sm" />}
          onClick={openEditPanelModal}
        >
          {t('Edit panel…')}
        </Menu.Item>

        <Menu.Item
          data-tour={`output-panel-${index}-options-delete-panel`}
          color="red"
          // The theme's red text, which passes AA, where the item's own is red.6
          c="var(--mantine-color-red-text)"
          leftSection={<CustomIcon icon="tabler:trash" size="sm" />}
          onClick={openDeletionModal}
        >
          {t('Delete panel…')}
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}

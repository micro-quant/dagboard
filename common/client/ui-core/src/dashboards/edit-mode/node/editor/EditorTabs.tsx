// The node editor's tabs: the inputs' links and values, the outputs' aliases, the settings and
// the CSS, each where the node has any.
import { t } from '@microquant/model/core/i18n/locale';
import { Box, Tabs, Text } from '@mantine/core';
import type {
  NodeSlot,
  NodeType,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import { CommonInfoIndicator } from '@microquant/ui-kit/core/common/CommonInfoIndicator.tsx';

import { CssEditor } from '../CssEditor.tsx';
import type { OutputAlias } from '../node-edits.ts';
import InputSlotConnector from '../node-slots/InputConnector.tsx';
import type { NodeView } from './node-view.ts';
import { OutputsEditor } from './OutputsEditor.tsx';
import { SettingsEditor } from './SettingsEditor.tsx';
import type { FieldErrors } from './useFieldErrors.ts';
import type { NodeEdits } from './useNodeEdits.ts';

export function EditorTabs({
  nodeId,
  view,
  edits,
  errors,
  outputsWithAlias,
  nodesById,
  nodeAliases,
}: {
  nodeId: number;
  view: NodeView;
  edits: NodeEdits;
  errors: FieldErrors;
  outputsWithAlias: OutputAlias[];
  nodesById: Record<number, NodeType>;
  nodeAliases: Record<string, NodeSlot>;
}) {
  const { tabs, title, icon, widget, cssInfo } = view;
  const { node, setNode } = edits;
  const settings = node.settings;
  return (
    // A hidden tab stays mounted, with its fields as they are, inside React's Activity, which
    // cleans up its effects and runs them again as it shows. The CSS tab's code editor disposes of
    // itself as its effects are cleaned up and can't run them again, so that tab alone is mounted
    // only while it shows, and gets a new editor each time.
    <Tabs orientation="horizontal" defaultValue={tabs.first} keepMounted={false}>
      <Tabs.List data-tour="node-editor-tabs">
        {tabs.inputs && <Tabs.Tab value="inputs">{t('Inputs')}</Tabs.Tab>}
        {tabs.outputs && <Tabs.Tab value="outputs">{t('Outputs')}</Tabs.Tab>}
        {tabs.settings && <Tabs.Tab value="settings">{t('Settings')}</Tabs.Tab>}
        {tabs.css && <Tabs.Tab value="css">{t('CSS')}</Tabs.Tab>}
      </Tabs.List>
      {tabs.inputs && (
        <Tabs.Panel value="inputs" pt="xs" data-tour="node-editor-inputs" keepMounted>
          <Text size="sm" c="dimmed" data-testid="node-editor-inputs-hint">
            {t('Each input takes its value from another brick or widget, or from a fixed value you enter.')}
          </Text>
          <InputSlotConnector
            nodeId={nodeId}
            node={node}
            nodesById={nodesById}
            nodeAliases={nodeAliases}
            edges={edits.edges}
            onModifyNode={(updatedNode) => {
              setNode(updatedNode);
            }}
            onAddEdge={edits.addEdge}
            onRemoveEdge={edits.removeEdge}
            {...errors.inputs}
          />
        </Tabs.Panel>
      )}
      {tabs.outputs && (
        <Tabs.Panel value="outputs" pt="xs" keepMounted>
          <Text size="sm" c="dimmed" data-testid="node-editor-outputs-hint">
            {t("An alias names an output in the lists of links of other bricks and widgets, in place of its brick's name and the output's.")}
          </Text>
          <OutputsEditor
            outputsWithAlias={outputsWithAlias}
            updateAlias={edits.setAlias}
          />
        </Tabs.Panel>
      )}
      {tabs.settings && (
        <Tabs.Panel value="settings" pt="xs" keepMounted>
          <SettingsEditor
            settingsConfig={view.tabSettings}
            // A built-in widget's settings show in the app's language
            translated={widget !== undefined && widget.source === undefined}
            settings={settings}
            nodeIcon={icon}
            nodeTitle={title}
            nodeToEdit={node}
            updateNode={(updatedNode) => {
              setNode(updatedNode);
            }}
            {...errors.settings}
          />
        </Tabs.Panel>
      )}
      {tabs.css && (
        <Tabs.Panel value="css" pt="xs">
          <Box pt="xs">
            <CssEditor
              label={
                <CommonInfoIndicator
                  info={{
                    ...cssInfo,
                    title,
                    icon: icon,
                    subtitle: 'CSS',
                  }}
                >
                  {t('CSS')}
                </CommonInfoIndicator>
              }
              language="css"
              value={settings.find((s) => s.name == 'CSS')?.value as string}
              onChange={edits.setCss}
            />
          </Box>
        </Tabs.Panel>
      )}
    </Tabs>
  );
}

import { t } from '@microquant/model/core/i18n/locale';
import { useState } from 'react';
import { ActionIcon, Group, Tooltip } from '@mantine/core';
import { SearchableSelect } from '@microquant/ui-kit/core/custom/SearchableSelect.tsx';
import { fromFunctionMetdata } from '@microquant/model/core/utils/converters/function-metadata-converter';
import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import type {
  NamedVariable,
  WidgetConfig,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { switchedSlots } from '@microquant/model/dashboards/utils/slot-mapping';
import { extractFunctionSettings } from '@microquant/model/dashboards/utils/wrapped-dashboard-utils';
import { CommonInfoIndicator } from '@microquant/ui-kit/core/common/CommonInfoIndicator.tsx';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { cv } from '@microquant/ui-kit/core/utils/constants.ts';

import { useBackend } from '../../../core/backend/BackendProvider.tsx';
import { useScope } from '../../../core/tenant/TenantProvider.tsx';
import useAllFunctions from '../../hooks/useAllFunctions.ts';
import { BRICK_NAMES } from '../../utils/brick-names.ts';
import { useWidgetRegistry } from '../../widgets/widgetRegistry.ts';
import { bricksFor } from './function/Selection.tsx';

interface SelectedNodeAlternatorProps {
  node: NodeType;
  nodeId: number;
  /** The dagboard's bucket: where the backend has sources side by side, a brick's alternatives are its source's and the libraries' only. */
  bucket?: string;
  reOpenEditor: (selectedNode: NodeType, nodeId?: number) => void;
}

export const SelectedNodeAlternator = ({
  node,
  nodeId,
  bucket,
  reOpenEditor,
}: SelectedNodeAlternatorProps) => {
  // ** global state ** //
  const scope = useScope();
  const { workspaceSources } = useBackend();
  const { data: everyFunction } = useAllFunctions();
  const allFunctions = everyFunction && {
    items: bricksFor(
      everyFunction.items,
      scope,
      workspaceSources === undefined ? undefined : bucket
    ),
  };
  const widgets = useWidgetRegistry();

  // ** local state ** //
  const [filters, setFilters] = useState({
    matchInputs: true,
    matchOutputs: true,
  });

  // ** local vars ** //
  const isInputWidget = node.type === 'inpWidget';
  const isVizWidget = node.type === 'vizWidget';
  const isFunction = node.type === 'function';

  const inputWidgetConfigs = widgets.list('input').map(({ config }) => config);
  const vizWidgetConfigs = widgets
    .list('visualization')
    .map(({ config }) => config);
  const sameTypeWidgets = isInputWidget
    ? inputWidgetConfigs
    : isVizWidget
      ? vizWidgetConfigs
      : Object.entries(allFunctions?.items || []).map(
          ([functionId, functionMetadata]) => {
            const converted = fromFunctionMetdata(functionMetadata);

            return {
              ...converted,
              functionId,
              id: functionId,
            };
          }
        );

  const exactMatchWidgets = [];
  const partialMatchWidgets = [];
  const noMatchWidgets = [];

  for (const widget of sameTypeWidgets) {
    const exactMatchInputs =
      !filters.matchInputs ||
      isNodeExactMatchInputs(node, widget as WidgetConfig);
    const exactMatchOutputs =
      !filters.matchOutputs ||
      isNodeExactMatchOutputs(node, widget as WidgetConfig);

    const partialMatchInputs =
      filters.matchInputs &&
      isNodePartialMatchInputs(node, widget as WidgetConfig);
    const partialMatchOutputs =
      filters.matchOutputs &&
      isNodePartialMatchOutputs(node, widget as WidgetConfig);

    if (exactMatchInputs && exactMatchOutputs) {
      exactMatchWidgets.push(widget);
    } else if (partialMatchInputs || partialMatchOutputs) {
      partialMatchWidgets.push(widget);
    } else {
      noMatchWidgets.push(widget);
    }
  }

  const data = [
    {
      group: t('Exact Match'),
      items: exactMatchWidgets.map((widget) =>
        'subType' in widget ? widget.subType : widget.id
      ),
    },
    {
      group: t('Partial Match'),
      items: partialMatchWidgets.map((widget) =>
        'subType' in widget ? widget.subType : widget.id
      ),
    },
    {
      group: t('No Match'),
      items: noMatchWidgets.map((widget) =>
        'subType' in widget ? widget.subType : widget.id
      ),
    },
  ];

  // ** handlers ** //
  // The node keeps the slots that the new type has too, by name and type, with their values
  const mergeInputsAndOutputs = (
    newNodeConfig: WidgetConfig,
    currentNode: NodeType
  ) =>
    switchedSlots(currentNode, {
      inputs: newNodeConfig.inputs as NamedVariable[],
      outputs: newNodeConfig.outputs as NamedVariable[],
    });

  const handleNodeChange = (value: string | null) => {
    if (isInputWidget) {
      const selectedConfig = inputWidgetConfigs.find(
        (config) => config.subType === value
      );

      const newInputsAndOutputs = mergeInputsAndOutputs(selectedConfig!, node);

      reOpenEditor(
        {
          label: node.label,
          type: 'inpWidget',
          // It stays where it is: the dagboard's inputs, a tab or a panel
          location: node.location,
          settings: selectedConfig!.settings as NamedVariable[],
          subType: selectedConfig!.subType,
          ...newInputsAndOutputs,
        },
        nodeId
      );
    } else if (isVizWidget) {
      const selectedConfig = vizWidgetConfigs.find(
        (config) => config.subType === value
      );

      const newInputsAndOutputs = mergeInputsAndOutputs(selectedConfig!, node);

      reOpenEditor(
        {
          label: node.label,
          type: 'vizWidget',
          subType: selectedConfig!.subType,
          layouts: node.layouts,
          settings: selectedConfig!.settings as NamedVariable[],
          ...newInputsAndOutputs,
        },
        nodeId
      );
    } else if (isFunction) {
      const selectedFunctionMetadata = sameTypeWidgets.find(
        (func) => 'id' in func && func.id === value
      )!;

      const newInputsAndOutputs = mergeInputsAndOutputs(
        selectedFunctionMetadata as WidgetConfig,
        node
      );

      reOpenEditor(
        {
          type: 'function',
          functionId:
            ('functionId' in selectedFunctionMetadata &&
              selectedFunctionMetadata?.functionId) ||
            '',
          doc:
            ('doc' in selectedFunctionMetadata &&
              selectedFunctionMetadata?.doc) ||
            '',
          settings: extractFunctionSettings(),
          ...newInputsAndOutputs,
        },
        nodeId
      );
    }
  };

  return (
    <SearchableSelect
      styles={{ label: { width: '100%' } }}
      label={
        <Group justify="space-between" w="100%">
          <CommonInfoIndicator
            info={{
              description:
                t('Change the selected node to a different type. Inputs and outputs will be preserved where possible, settings will be lost.'),
            }}
          >
            {t('Change {brick}', { brick: BRICK_NAMES[node.type] })}
          </CommonInfoIndicator>
          <Group gap="4px" pb="2px">
            <Tooltip label={t('Group By Inputs Match')}>
              <ActionIcon
                size="sm"
                variant={filters.matchInputs ? 'filled' : 'default'}
                color={filters.matchInputs ? cv.primary : 'gray'}
                onClick={() =>
                  setFilters((prev) => ({
                    ...prev,
                    matchInputs: !prev.matchInputs,
                  }))
                }
                aria-label={t('Group By Inputs Match')}
              >
                <CustomIconWrapper icon="tabler:login-2" />
              </ActionIcon>
            </Tooltip>
            <Tooltip label={t('Group By Outputs Match')}>
              <ActionIcon
                size="sm"
                variant={filters.matchOutputs ? 'filled' : 'default'}
                color={filters.matchOutputs ? cv.primary : 'gray'}
                onClick={() =>
                  setFilters((prev) => ({
                    ...prev,
                    matchOutputs: !prev.matchOutputs,
                  }))
                }
                aria-label={t('Group By Outputs Match')}
              >
                <CustomIconWrapper icon="tabler:logout" />
              </ActionIcon>
            </Tooltip>
          </Group>
        </Group>
      }
      data={data}
      value={isFunction ? node.functionId : node.subType}
      onChange={handleNodeChange}
    />
  );
};

function isNodeExactMatchInputs(node: NodeType, widget: WidgetConfig) {
  return (
    node.inputs.length === widget.inputs.length &&
    node.inputs.every((input, idx) => {
      return (
        input.type === widget.inputs[idx]?.type &&
        input.container === widget.inputs[idx]?.container
      );
    })
  );
}

function isNodePartialMatchInputs(node: NodeType, widget: WidgetConfig) {
  return node.inputs.some((input, idx) => {
    return (
      input.type === widget.inputs[idx]?.type &&
      input.container === widget.inputs[idx]?.container
    );
  });
}

function isNodeExactMatchOutputs(node: NodeType, widget: WidgetConfig) {
  return (
    node.outputs.length === widget.outputs.length &&
    node.outputs.every((output, idx) => {
      return (
        output.type === widget.outputs[idx]?.type &&
        output.container === widget.outputs[idx]?.container
      );
    })
  );
}

function isNodePartialMatchOutputs(node: NodeType, widget: WidgetConfig) {
  return node.outputs.some((output, idx) => {
    return (
      output.type === widget.outputs[idx]?.type &&
      output.container === widget.outputs[idx]?.container
    );
  });
}

import { t } from '@microquant/model/core/i18n/locale';
import { forwardRef, useState, type ReactNode } from 'react';
import { Box, Stack, Text } from '@mantine/core';
import { generateMQSpecificDefaults } from '@microquant/model/core/utils/default-data-util';
import type {
  Edge,
  NodeSlot,
  NodeType,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import type {
  AllTypes,
  NamedVariable,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';
import {
  findDependantNodes,
  makeEdgeByTargetVarByTargetNodeId,
} from '@microquant/model/dashboards/utils/wrapped-dashboard-utils';
import { widgetKindOf } from '@microquant/model/dashboards/widgets/WidgetRegistry';
import CustomSelect from '@microquant/ui-kit/core/custom/CustomSelect.tsx';
import { DAGBOARD_FUNCTION_ICON } from '@microquant/ui-kit/core/utils/constants.ts';

import { FormField } from '../../../../core/common/CommonForm/components/FormField.tsx';
import { UNKNOWN_WIDGET_ICON } from '../../../widgets/UnknownWidget.tsx';
import {
  useWidgetRegistry,
  type AppWidgetRegistry,
} from '../../../widgets/widgetRegistry.ts';
import {
  clearsInput,
  inputField,
} from '../../../../functions/components/InputsSection.tsx';
import { removeOrgPrefix } from '../../../../functions/utils/fn-utils.ts';
import ReferenceToggleWrapper from './ReferenceToggleWrapper.tsx';

interface InputSlotHandle {
  isValid: boolean;
}

interface InputSlotConnectorProps {
  nodeId: number;
  node: NodeType;
  nodesById: Record<number, NodeType>;
  nodeAliases: Record<string, NodeSlot>;
  edges: Edge[];
  onModifyNode: (node: NodeType) => void;
  onAddEdge: (edge: Edge) => void;
  onRemoveEdge: (edge: Edge) => void;
  errorsMap: Record<string, string | null>;
  onFieldValidationChange: (fieldName: string, error: string | null) => void;
  validateField: (fieldName: NamedVariable, value: unknown) => string | null;
}

function constructNodeIdLabel(
  widgets: AppWidgetRegistry,
  nodeId: number,
  node: NodeType,
  _numOutputs: number,
  outputName: string,
  alias?: string
): { label: string; icon: string } {
  let label;
  let icon;
  switch (node.type) {
    case 'function':
      icon = DAGBOARD_FUNCTION_ICON;
      if (alias) {
        label = alias;
      } else {
        label =
          removeOrgPrefix(node.functionId) +
          (outputName ? `:${outputName}` : '');
      }
      break;
    case 'inpWidget':
    case 'vizWidget':
      label = alias
        ? alias
        : (node.label || node.subType) + (outputName ? `:${outputName}` : '');
      icon =
        widgets.get(widgetKindOf(node), node.subType)?.config.icon ??
        UNKNOWN_WIDGET_ICON;
      break;
  }
  return { label: `${nodeId} ${label}`, icon };
}

/**
 * What a fixture's table holds, above it, for a series or a table input: its index columns
 * and its values'.
 */
function fixtureTableHint(container: NamedVariable['container']): string | undefined {
  switch (container) {
    case 'series':
      return t('A fixed series: its index columns, such as timestamp and id, label each row, and its value column holds the values.');
    case 'dataframe':
      return t('A fixed table: its index column, such as id, labels each row, and its other columns, such as value, hold the values.');
    // A scalar, an array or a map has no index columns to explain
    default:
      return undefined;
  }
}

const InputSlotConnector = forwardRef<InputSlotHandle, InputSlotConnectorProps>(
  (
    {
      nodeId,
      node,
      nodesById,
      nodeAliases,
      edges,
      onModifyNode,
      onAddEdge,
      onRemoveEdge,
      errorsMap,
      onFieldValidationChange,
      validateField,
    },
    _ref
  ) => {
    const widgets = useWidgetRegistry();
    const nodeAliasesByNodeIdBySlotKey = Object.entries(nodeAliases).reduce(
      (m: Record<number, Record<string, string>>, [alias, nodeSlot]) => {
        m[nodeSlot.nodeId] = m[nodeSlot.nodeId] || {};
        m[nodeSlot.nodeId]![nodeSlot.slotKey] = alias;
        return m;
      },
      {}
    );
    const edgeByTargetVarByTargetNodeId =
      makeEdgeByTargetVarByTargetNodeId(edges);
    const edgeByTargetVar = edgeByTargetVarByTargetNodeId[nodeId] || {};

    const dependantNodes = findDependantNodes(edges, nodeId || -1);
    const nodeInputs = node.inputs;
    const dataRefsAndFixtureBySlotKey = nodeInputs.reduce(
      (
        m: {
          [k: string]: {
            dataRefs: { value: string; label: string; icon: string }[];
            fixture?: AllTypes;
          };
        },
        input
      ) => {
        const { container: inputObjectType, type: inputType } = input;
        const dataRefs = Object.entries(nodesById)
          .filter(([nodeIdStr]) => {
            return dependantNodes.indexOf(parseInt(nodeIdStr)) == -1;
          })
          .map(([nodeIdStr, node]) => {
            const nodeId = parseInt(nodeIdStr);
            const outputs = node.outputs;
            return outputs
              .filter((output) => {
                return (
                  (output.type == 'unknown' ||
                    inputType == 'unknown' ||
                    inputType == output.type) &&
                  inputObjectType == output.container
                );
              })
              .map((output) => {
                const { name: outputName } = output;
                const vertexKey = `${nodeId}:${outputName}`;
                return {
                  value: vertexKey,
                  ...constructNodeIdLabel(
                    widgets,
                    nodeId,
                    node,
                    outputs.length,
                    outputName,
                    nodeAliasesByNodeIdBySlotKey[nodeId]?.[outputName]
                  ),
                };
              });
          })
          .flatMap((arr) => arr);
        m[input.name] = { dataRefs, fixture: input.fixtureValue };
        return m;
      },
      {}
    );

    const [refsBySlot, setRefsBySlot] = useState(
      Object.entries(dataRefsAndFixtureBySlotKey).reduce(
        (m: { [key: string]: boolean }, [slot, { fixture, dataRefs }]) => {
          m[slot] = fixture == undefined && dataRefs.length > 0;
          return m;
        },
        {}
      )
    );
    // the defaulted inputs whose fields were cleared, which show empty until typed in again
    const [cleared, setCleared] = useState<ReadonlySet<string>>(new Set());
    const setClearedInput = (name: string, clears: boolean) =>
      setCleared((old) => {
        if (old.has(name) === clears) return old;
        const next = new Set(old);
        if (clears) next.add(name);
        else next.delete(name);
        return next;
      });

    return (
      <>
        {nodeInputs.map((input) => {
          const {
            name: varName,
            defaultValue: defaultValue,
            fixtureValue: fixture,
          } = input;
          const isRef = refsBySlot[varName] || false;
          const edge = edgeByTargetVar[varName];
          const { dataRefs } = dataRefsAndFixtureBySlotKey[varName]!;
          let component: ReactNode;

          if (!isRef || dataRefs.length == 0) {
            // is an InputFixture, contains Value OR null
            const tableHint = fixtureTableHint(input.container);
            // A defaulted input cleared shows empty, with its default as the placeholder, as on
            // the brick page
            const shown = cleared.has(varName)
              ? inputField(input, true)
              : { field: input, value: fixture ?? defaultValue };
            const field = (
              <FormField
                field={shown.field}
                value={shown.value}
                error={errorsMap[varName] ?? undefined}
                onChange={(_, newValue) => {
                  // a defaulted input cleared has no fixture, so a run uses its default, rather
                  // than the empty field's '', which is no number
                  const clears =
                    defaultValue != null && clearsInput(input, newValue);
                  const fixtureValue = clears ? undefined : newValue;
                  setClearedInput(varName, clears);
                  const updatedNode: NodeType = {
                    ...node,
                    inputs: node.inputs.map((input) =>
                      input.name == varName
                        ? ({
                            ...input,
                            fixtureValue,
                          } as NamedVariable)
                        : input
                    ),
                  };

                  onModifyNode(updatedNode);

                  if (errorsMap[varName] != null) {
                    const err = validateField(input, fixtureValue);
                    onFieldValidationChange(varName, err);
                  }
                }}
                onBlur={() => {
                  const err = validateField(input, fixture ?? defaultValue);
                  onFieldValidationChange(varName, err);
                }}
                withTypeHints
              />
            );
            component =
              tableHint === undefined ? (
                field
              ) : (
                <Stack gap={4}>
                  <Text
                    size="xs"
                    c="dimmed"
                    data-testid="fixture-table-hint"
                  >
                    {tableHint}
                  </Text>
                  {field}
                </Stack>
              );
          } else {
            // is a Reference, might have an arc if set
            const sourceKey =
              edge == undefined
                ? null
                : `${edge.sourceNodeId}:${edge.sourceVariableName}`;
            component = (
              <CustomSelect
                data-tour={`input-slot-connector-${varName}`}
                label={varName}
                placeholder={t('Link')}
                data={dataRefs}
                value={sourceKey}
                onChange={(newValue) => {
                  // remove old arc (if it was present) and add new arc
                  if (edge) {
                    onRemoveEdge(edge);
                  }
                  if (newValue) {
                    const parts = newValue.split(':');
                    onAddEdge({
                      sourceNodeId: parseInt(parts[0]!),
                      sourceVariableName: parts[1]!,
                      targetNodeId: -1, // expected to be updated by caller function
                      targetVariableName: varName,
                    });
                  }
                }}
                required={defaultValue === undefined}
              />
            );
          }
          return (
            <Box key={varName} pt="xs">
              <ReferenceToggleWrapper
                key={varName}
                isRef={isRef}
                disableRef={dataRefs.length == 0}
                onToggle={() => {
                  // An error belongs to the field the switch replaces, so it goes with it:
                  // left behind, it would keep the editor's Save disabled with no error shown.
                  if (errorsMap[varName] != null) {
                    onFieldValidationChange(varName, null);
                  }
                  setClearedInput(varName, false);
                  if (!isRef) {
                    // remove inputFixuture for slotKey

                    const updatedNode = {
                      ...node,
                      inputs: node.inputs.map((input) => {
                        if (input.name == varName) {
                          return { ...input, fixtureValue: undefined };
                        }
                        return input;
                      }),
                    };
                    onModifyNode(updatedNode);
                    setRefsBySlot((old) => ({ ...old, [varName]: true }));
                  } else {
                    // An input with a default keeps no fixture, so its field shows the
                    // default and a run uses it, as for an input that opens fixed. One
                    // without a default starts from its type's blank value.
                    const updatedNode: NodeType = {
                      ...node,
                      inputs: node.inputs.map((input) =>
                        input.name == varName
                          ? ({
                              ...input,
                              fixtureValue:
                                input.defaultValue === undefined
                                  ? generateMQSpecificDefaults(
                                      input.type,
                                      input.container
                                    )
                                  : undefined,
                            } as NamedVariable)
                          : input
                      ),
                    };

                    onModifyNode(updatedNode);

                    // add inputFixture for slotKey and remove arc if it exists
                    if (edge) {
                      onRemoveEdge(edge);
                    }
                    setRefsBySlot((old) => {
                      const newRefs = { ...old };
                      delete newRefs[varName];
                      return newRefs;
                    });
                  }
                }}
              >
                {component}
              </ReferenceToggleWrapper>
            </Box>
          );
        })}
      </>
    );
  }
);
InputSlotConnector.displayName = 'InputSlotConnector';

export default InputSlotConnector;

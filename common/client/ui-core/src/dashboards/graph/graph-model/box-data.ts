// What a box of the graph shows: its node's label, slots, kind, highlight and run state.
import { t } from '@microquant/model/core/i18n/locale';
import type { DefaultMantineColor } from '@mantine/core';

import type { RuntimeDescriptor } from '@microquant/api-core';
import type { FunctionsMetadataJson } from '@microquant/contracts/shared/faasd';
import type {
  NodeType as DagboardNode,
  ErrorValue,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { errorCodeToErrorColor } from '@microquant/model/dashboards/utils/converters/error-converter';

import type { Scope } from '../../../core/tenant/scope.ts';
import { graphLanguage } from '../../../functions/brick-language.ts';
import {
  brickKindOf,
  brickNameOf,
  isNodeFunctionOfType,
  type BrickKind,
} from '../../../functions/utils/fn-utils.ts';
import type { NodeRunState } from '../../providers/DagboardProvider/utils/runProgress.ts';

export type NodeType = 'function' | 'vizWidget' | 'inputWidget';

export type NodeHighlight = {
  color?: DefaultMantineColor;
  msg: string;
  icon?: string;
  iconColor?: string;
};

export interface BoxData {
  /**
   * What names the box and its wires for screen readers: its node's number and the name its box
   * shows, a brick's name, or a widget's label, or its type where it has none
   */
  label: string;
  subtype: string;
  description: string;
  targets: NamedVariable[];
  sources: NamedVariable[];
  nodeType: NodeType;
  /**
   * A brick's kind, from its metadata: a Link Brick's box has its own colour. A brick whose
   * metadata isn't there, or isn't loaded yet, is a Logic Brick, and a widget has none.
   */
  brickKind?: BrickKind;
  /**
   * A brick's language, such as `R`, where the catalogue has more than one: its box's
   * badge. None for a widget, or a brick whose metadata isn't loaded.
   */
  language?: string;
  nodeId: number;
  highlight?: NodeHighlight;
  /** The node's state in the last run that included it */
  runState?: NodeRunState;
  errorTargets?: string;
  node: DagboardNode;
  selectableSlots: { inputs: string[]; outputs: string[] };
  isConnecting?: 'source' | 'target' | undefined;
  /** In the read-only runtime graph, which changes nothing and shows every run state, done too */
  readOnly: boolean;
  /**
   * In the compact graph: one box without the slots, with a handle on each side its
   * slots would be on, for the wires box to box
   */
  compact: boolean;
}

export function constructBoxData(
  nodeId: number,
  node: DagboardNode,
  hasError: boolean,
  computeErrors: Record<number, ErrorValue>,
  runState: NodeRunState | undefined,
  selectableSlots: { inputs: string[]; outputs: string[] },
  isConnecting: 'source' | 'target' | undefined,
  scope: Scope,
  readOnly: boolean,
  compact: boolean,
  functions?: FunctionsMetadataJson['items'],
  runtimes: readonly RuntimeDescriptor[] = []
): BoxData {
  const hasErrorHighlight = hasError || computeErrors[nodeId] != undefined;
  const hasPrivateFuncHighlight = isNodeFunctionOfType(node, 'private', scope);
  const hasTempFuncHighlight = isNodeFunctionOfType(node, 'temporary', scope);
  const highlight: NodeHighlight | undefined = hasErrorHighlight
    ? {
        color: errorCodeToErrorColor(computeErrors[nodeId]?.code) || 'red',
        msg: computeErrors[nodeId]?.msg || t('Error'),
      }
    : hasPrivateFuncHighlight
      ? {
          color: undefined,
          msg: t('Private Logic Brick'),
          icon: 'tabler:lock',
          iconColor: 'var(--mantine-color-orange-6)',
        }
      : hasTempFuncHighlight
        ? {
            color: undefined,
            msg: t('User-Defined Logic Brick'),
            icon: 'tabler:user',
            iconColor: 'var(--mantine-color-yellow-6)',
          }
        : undefined;

  const data: Omit<BoxData, 'nodeType'> = {
    label: 'unknown',
    subtype: '',
    description: '',
    sources: node.outputs,
    targets: node.inputs,
    nodeId: nodeId,
    highlight,
    runState,
    node: node,
    selectableSlots,
    isConnecting,
    readOnly,
    compact,
  };
  switch (node.type) {
    case 'function': {
      const { name, module } = brickNameOf(node.functionId);

      return {
        ...data,
        label: `${nodeId} ${name}`,
        nodeType: 'function',
        brickKind: brickKindOf(functions?.[node.functionId]),
        language: graphLanguage(
          functions?.[node.functionId]?.runtimeEnvId,
          runtimes
        ),
        description: module,
      };
    }
    case 'inpWidget': {
      return {
        ...data,
        label: `${nodeId} ${node.label || node.subType}`,
        description: node.label,
        subtype: node.subType,
        nodeType: 'inputWidget',
      };
    }
    case 'vizWidget': {
      return {
        ...data,
        label: `${nodeId} ${node.label || node.subType}`,
        description: node.label,
        subtype: node.subType,
        nodeType: 'vizWidget',
      };
    }
  }
}

/** The compute errors in the dagboard's values, by node */
export function computeErrorsOf(
  valuesByNodeId: Record<number, { error?: ErrorValue }>
): Record<number, ErrorValue> {
  return Object.entries(valuesByNodeId)
    .filter(([_nodeIdStr, value]) => {
      return value.error != undefined;
    })
    .reduce((m: Record<number, ErrorValue>, [nodeIdStr, value]) => {
      m[parseInt(nodeIdStr)] = value.error!;
      return m;
    }, {});
}

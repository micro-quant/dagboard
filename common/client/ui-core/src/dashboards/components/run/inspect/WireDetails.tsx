import { useState } from 'react';
import { Stack, Tabs, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import type {
  Edge,
  ErrorOrNamedVariableWithValues,
} from '@microquant/model/dashboards/types/DashboardWrapper';

import { WIRE_STATE_LABELS, wireStateOf } from '../../../graph/wire-state.ts';
import { useDagboardContext } from '../../../providers/DagboardProvider/DagboardProvider.tsx';
import type { NodeRunState } from '../../../providers/DagboardProvider/utils/runProgress.ts';
import { Missing } from './Missing.tsx';
import { nodeName } from './node-name.ts';
import { describeSourceState, runTime } from './run-text.ts';
import { Intro, Section, StateLine } from './Section.tsx';
import { Value } from './Value.tsx';
import {
  carriedValue,
  edgeTab,
  firstTab,
  wireEdgesOf,
  type InspectedWire,
} from './wire-edges.ts';

/** A wire's value: for each of its edges, the source's output it carries */
export function WireDetails({ inspected }: { inspected: InspectedWire }) {
  // ** global state ** //
  const { sourceNodeId, targetNodeId } = inspected;
  const edges = useDagboardContext((s) => s.edges);
  const source = useDagboardContext((s) => s.nodesById[sourceNodeId]);
  const target = useDagboardContext((s) => s.nodesById[targetNodeId]);
  const state = useDagboardContext((s) => s.nodeRunStates[sourceNodeId]);
  const results = useDagboardContext((s) => s.resultsByNodeId[sourceNodeId]);
  const tookMs = useDagboardContext((s) => s.nodeRunMs[sourceNodeId]);
  const ranAt = useDagboardContext((s) => s.nodeRunAt[sourceNodeId]);

  // ** local vars ** //
  const wireEdges = wireEdgesOf(edges, inspected);

  // ** local state ** //
  const [tab, setTab] = useState<string | null>(firstTab(inspected, wireEdges));

  const wireState = wireStateOf(state);
  const baseName = nodeName(source, sourceNodeId);
  const edgeValue = (edge: Edge) => (
    <EdgeValue
      edge={edge}
      results={results}
      state={state}
      sourceNodeId={sourceNodeId}
      baseName={baseName}
    />
  );

  return (
    <Stack gap="lg">
      <Intro>
        {ranAt === undefined
          ? t('The value this wire carries from {name}, which hasn’t run since the dagboard opened.', { name: baseName })
          : t('The value this wire carried from {name} in the dagboard’s last run of it, at {time}.', { name: baseName, time: runTime(ranAt) })}
      </Intro>
      <Section
        title={t('Last run')}
        description={t('Whether its value came through, from its source’s state.')}
      >
        <Stack gap={0}>
          <StateLine label={WIRE_STATE_LABELS[wireState]} state={wireState} />
          <Text size="xs" c="dimmed">
            {describeSourceState(baseName, state, tookMs)}
          </Text>
        </Stack>
      </Section>
      <Section
        title={t('Value')}
        description={t('The output of {name} that it carries to {target}.', { name: baseName, target: nodeName(target, targetNodeId) })}
      >
        {wireEdges.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("It's no longer on the dagboard.")}
          </Text>
        ) : wireEdges.length === 1 ? (
          edgeValue(wireEdges[0]!)
        ) : (
          <Tabs value={tab} onChange={setTab} keepMounted={false}>
            <Tabs.List>
              {wireEdges.map((edge) => (
                <Tabs.Tab key={edgeTab(edge)} value={edgeTab(edge)}>
                  {edgeTab(edge)}
                </Tabs.Tab>
              ))}
            </Tabs.List>
            {wireEdges.map((edge) => (
              <Tabs.Panel key={edgeTab(edge)} value={edgeTab(edge)} pt="sm">
                {edgeValue(edge)}
              </Tabs.Panel>
            ))}
          </Tabs>
        )}
      </Section>
    </Stack>
  );
}

/** The source's output an edge carries, or why it carries none */
function EdgeValue({
  edge,
  results,
  state,
  sourceNodeId,
  baseName,
}: {
  edge: Edge;
  results: ErrorOrNamedVariableWithValues | undefined;
  state: NodeRunState | undefined;
  sourceNodeId: number;
  baseName: string;
}) {
  if (results?.error) {
    return (
      <Text size="sm" c="red">
        {t('Its source failed, so it carried nothing.')}
      </Text>
    );
  }
  const variable = carriedValue(results, edge);
  return variable ? (
    <Value variable={variable} baseName={baseName} />
  ) : (
    <Missing nodeId={sourceNodeId} state={state} />
  );
}

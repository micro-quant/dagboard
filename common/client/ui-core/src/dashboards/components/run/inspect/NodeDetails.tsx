import { Stack, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';

import {
  NodeError,
  NodeLogs,
} from '../../../edit-mode/view-node-data/components/NodeDataOutputs.tsx';
import { useHasBrickCode } from '../../../hooks/useBrickCode.ts';
import { useDagboardContext } from '../../../providers/DagboardProvider/DagboardProvider.tsx';
import { BrickCode } from './BrickCode.tsx';
import { Missing } from './Missing.tsx';
import { nodeName } from './node-name.ts';
import { describeNodeState, runTime } from './run-text.ts';
import { Intro, Section, StateLine } from './Section.tsx';
import { Values } from './Value.tsx';

const OUTPUTS: Record<NodeType['type'], () => string> = {
  function: () => t('What it returned, which its wires carry on.'),
  inpWidget: () => t('The value set in it, which its wires carry to the bricks.'),
  vizWidget: () => t('What it gives the bricks wired to it, such as a selection.'),
};

/**
 * A box's details: a brick's code, then its run: its state and time, its error and logs, then its
 * outputs and its inputs
 */
export function NodeDetails({ nodeId }: { nodeId: number }) {
  // ** global state ** //
  const node = useDagboardContext((s) => s.nodesById[nodeId]);
  const state = useDagboardContext((s) => s.nodeRunStates[nodeId]);
  const results = useDagboardContext((s) => s.resultsByNodeId[nodeId]);
  const inputs = useDagboardContext((s) => s.valuesByNodeId[nodeId]);
  const tookMs = useDagboardContext((s) => s.nodeRunMs[nodeId]);
  const ranAt = useDagboardContext((s) => s.nodeRunAt[nodeId]);
  const run = useDagboardContext((s) => s.run);
  const hasBrickCode = useHasBrickCode();

  if (node === undefined) {
    return <Text c="dimmed">{t("It's no longer on the dagboard.")}</Text>;
  }
  const name = nodeName(node, nodeId);
  const logs = results?.logs ?? [];
  return (
    <Stack gap="lg">
      {/* First, as what a click on the brick's box looks for, which its code mark says */}
      {hasBrickCode(node) && <BrickCode node={node} nodeId={nodeId} />}
      <Intro>
        {ranAt === undefined
          ? t('How this box ran and the values that went in and out of it. It hasn’t run since the dagboard opened.')
          : t('How this box ran and the values that went in and out of it, in the dagboard’s last run of it, at {time}.', { time: runTime(ranAt) })}
      </Intro>
      <Section
        title={t('Last run')}
        description={t('Its state, and how long it took from the start of the run.')}
      >
        <StateLine
          label={describeNodeState(state, tookMs)}
          state={state ?? 'idle'}
        />
        {!results?.error && state === 'failed' && run?.errorMessage && (
          <Text size="sm" c="red">
            {t('Run failed: {error}', { error: run.errorMessage })}
          </Text>
        )}
      </Section>
      {results?.error && (
        <Section
          title={t('Error')}
          description={t('Why it failed, and where in its code.')}
        >
          <NodeError error={results.error} withAllDetails />
        </Section>
      )}
      {logs.length > 0 && (
        <Section
          title={t('Logs')}
          description={t('What its code printed as it ran, its errors in red.')}
        >
          <NodeLogs logs={logs} withTitle={false} />
        </Section>
      )}
      {node.outputs.length > 0 && !results?.error && (
        <Section title={t('Outputs')} description={OUTPUTS[node.type]()}>
          {results === undefined || results.values.length === 0 ? (
            <Missing nodeId={nodeId} state={state} />
          ) : (
            <Values values={results} baseName={name} />
          )}
        </Section>
      )}
      {node.type !== 'inpWidget' && node.inputs.length > 0 && (
        <Section
          title={t('Inputs')}
          description={t('What its wires brought it: the inputs’ values and the other bricks’ outputs.')}
        >
          {inputs === undefined || inputs.values.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t('None yet.')}
            </Text>
          ) : (
            <Values values={inputs} baseName={name} />
          )}
        </Section>
      )}
    </Stack>
  );
}

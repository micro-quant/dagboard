import { t } from '@microquant/model/core/i18n/locale';
import { memo } from 'react';
import {
  Box,
  Button,
  Card,
  CloseButton,
  Group,
  Loader,
  Text,
  Tooltip,
} from '@mantine/core';

import { useDagboardContext } from '../../providers/DagboardProvider/DagboardProvider.tsx';
import {
  describeRun,
  formatElapsed,
  RUN_INDICATOR_DELAY_MS,
  useNow,
  useRunNoun,
} from './run-utils.ts';
import { AMBER_LIGHT, AMBER_TEXT, RunningDot } from './RunningMark.tsx';

interface RunIndicatorProps {
  /** In its own card, for where no input panel holds it */
  standalone?: boolean;
  /**
   * The toolbar's chip, as dagboard.ai's canvas draws it: "Building · 4 of 7 bricks",
   * with the run's progress as its tooltip, and a × that cancels the run. A box or a wire of the
   * graph shows its run details.
   */
  chip?: boolean;
  /**
   * The chip on a narrow toolbar, as a phone's, without its "Building ·", so that it leaves the
   * dagboard's name room beside it: its dot still says that the dagboard builds
   */
  compact?: boolean;
  /**
   * On a line of its own, as above a phone's inputs: its parts wrap onto a second line where the
   * line is too short for them all, as in a long run's time or a longer language's words
   */
  ownLine?: boolean;
}

/**
 * The run in progress: how many of its nodes are done and failed, how long it has taken, and
 * Cancel. It shows once a run has taken a second, so quick runs don't flash it.
 */
function RunIndicator({
  standalone = false,
  chip = false,
  compact = false,
  ownLine = false,
}: RunIndicatorProps) {
  // ** global state ** //
  const run = useDagboardContext((s) => s.run);
  const cancelRuns = useDagboardContext((s) => s.cancelRuns);
  const noun = useRunNoun();

  // ** local vars ** //
  const isRunning = run !== null && run.outcome === undefined;
  const now = useNow(isRunning);

  if (!isRunning || now - run.startedAt < RUN_INDICATOR_DELAY_MS) {
    return null;
  }

  // "4 of 7 bricks"
  const progress = t('{done} of {count, plural, one {# {noun, select, bricks {brick} other {node}}} other {# {noun, select, bricks {bricks} other {nodes}}}}', { done: run.doneCount, count: run.nodeCount, noun });

  if (chip) {
    return (
      <Group
        gap={0}
        wrap="nowrap"
        mih={32}
        pr={4}
        className="display-none-during-browser-print"
        data-tour="dagboard-run-indicator"
        style={{
          flexShrink: 0,
          borderRadius: 999,
          background: AMBER_LIGHT,
          color: AMBER_TEXT,
        }}
      >
        <Tooltip label={describeRun(run, now, noun)} withArrow>
          <Box pl={12} pr={6} py={6}>
            <Group gap={8} wrap="nowrap">
              <RunningDot />
              <Text
                ff="monospace"
                fz={12.5}
                c="inherit"
                style={{ whiteSpace: 'nowrap' }}
              >
                {compact
                  ? progress
                  : t('Building · {done} of {count, plural, one {# {noun, select, bricks {brick} other {node}}} other {# {noun, select, bricks {bricks} other {nodes}}}}', { done: run.doneCount, count: run.nodeCount, noun })}
                {run.failedCount > 0 && (
                  <Text span inherit c="red">
                    {` · ${t('{failed} failed', { failed: run.failedCount })}`}
                  </Text>
                )}
              </Text>
            </Group>
          </Box>
        </Tooltip>
        <Tooltip label={t('Cancel the run')} withArrow>
          <CloseButton
            size="sm"
            radius="xl"
            variant="transparent"
            c={AMBER_TEXT}
            aria-label={t('Cancel the run')}
            onClick={cancelRuns}
            data-tour="dagboard-run-cancel-button"
          />
        </Tooltip>
      </Group>
    );
  }

  const indicator = (
    <Group
      gap="sm"
      wrap={ownLine ? 'wrap' : 'nowrap'}
      className="display-none-during-browser-print"
      data-tour="dagboard-run-indicator"
      style={ownLine ? { rowGap: 4 } : undefined}
    >
      <Loader size="xs" />
      <Text size="sm" style={{ whiteSpace: 'nowrap' }}>
        {progress}
      </Text>
      {run.failedCount > 0 && (
        <Text size="sm" c="red" style={{ whiteSpace: 'nowrap' }}>
          {t('{failed} failed', { failed: run.failedCount })}
        </Text>
      )}
      <Text size="sm" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
        {formatElapsed(now - run.startedAt)}
      </Text>
      <Button
        size="compact-sm"
        variant="light"
        color="red"
        onClick={cancelRuns}
        data-tour="dagboard-run-cancel-button"
      >
        {t('Cancel')}
      </Button>
    </Group>
  );

  return standalone ? (
    <Card
      withBorder
      radius="md"
      p="xs"
      mx="14.4px"
      my="xs"
      className="display-none-during-browser-print"
    >
      {indicator}
    </Card>
  ) : (
    indicator
  );
}

export default memo(RunIndicator);

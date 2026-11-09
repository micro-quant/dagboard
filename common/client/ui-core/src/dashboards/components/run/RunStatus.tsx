import { VisuallyHidden } from '@mantine/core';

import { useDagboardContext } from '../../providers/DagboardProvider/DagboardProvider.tsx';
import {
  describeRun,
  RUN_INDICATOR_DELAY_MS,
  RUN_STATE_LABELS,
  useNow,
  useRunNoun,
} from './run-utils.ts';

/**
 * The run as the run indicator shows it, said by screen readers from a polite status region that's
 * always on the page: that it runs, once the indicator shows, and how it ended, for a run that
 * showed it. A failed run's error is said by the dagboard's error banner, an alert, so not twice.
 */
export function RunStatus() {
  // ** global state ** //
  const run = useDagboardContext((s) => s.run);
  const noun = useRunNoun();

  // ** local vars ** //
  const isRunning = run !== null && run.outcome === undefined;
  const now = useNow(isRunning);
  const shown =
    run !== null &&
    (run.endedAt ?? now) - run.startedAt >= RUN_INDICATOR_DELAY_MS;
  // While it runs, the same words each tick, so it's said once
  const said = !shown
    ? ''
    : isRunning
      ? RUN_STATE_LABELS.running
      : run.outcome === 'failed'
        ? ''
        : describeRun(run, now, noun);

  return (
    <VisuallyHidden role="status" data-testid="dagboard-run-status">
      {said}
    </VisuallyHidden>
  );
}

import { useEffect, useState, type ReactNode } from 'react';
import { VisuallyHidden } from '@mantine/core';

import { CrashBatch, CrashBatchContext } from './crash-batch.ts';

/**
 * A polite status region that says the crashes of the parts below it, such as a dagboard's
 * widgets, which their error boundaries report with `useCrashReport`: gathered, as `describe`
 * words them, and held while `held`. The region is on the page before anything is said in it, as
 * screen readers announce only a change to a live region they already know, and each message is a
 * new node, so that the same words are said again for a later crash.
 */
export function CrashStatus({
  describe,
  held = false,
  testId,
  children,
}: {
  /** The message for the parts that crashed, by their labels */
  describe: (labels: string[]) => string;
  held?: boolean;
  testId?: string;
  children: ReactNode;
}) {
  const [said, setSaid] = useState({ text: '', count: 0 });
  const [batch] = useState(
    () =>
      new CrashBatch((labels) =>
        setSaid((was) => ({ text: describe(labels), count: was.count + 1 }))
      )
  );

  useEffect(() => batch.hold(held), [batch, held]);
  useEffect(() => () => batch.dispose(), [batch]);

  return (
    <CrashBatchContext.Provider value={batch}>
      {children}
      <VisuallyHidden role="status" data-testid={testId}>
        {said.text && <span key={said.count}>{said.text}</span>}
      </VisuallyHidden>
    </CrashBatchContext.Provider>
  );
}

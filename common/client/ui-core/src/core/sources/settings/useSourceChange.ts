import { useState } from 'react';

import { rejectionMessage } from '../../backend/errors.ts';

/**
 * A source's row's changes, such as allowing a folder again: one at a time, with the row's buttons
 * disabled while it runs, then the list read again, or why it failed, until the next change.
 */
export function useSourceChange(refresh: () => void): {
  failed: string | undefined;
  busy: boolean;
  change: (call: () => Promise<unknown>) => Promise<void>;
} {
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);

  const change = async (call: () => Promise<unknown>) => {
    setBusy(true);
    setFailed(undefined);
    try {
      await call();
      refresh();
    } catch (error) {
      setFailed(await rejectionMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return { failed, busy, change };
}

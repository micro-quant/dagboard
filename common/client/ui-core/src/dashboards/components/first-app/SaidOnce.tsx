import { VisuallyHidden } from '@mantine/core';
import { useEffect, useState } from 'react';

// How long after it shows its live region says it: a screen reader says what changes in a live
// region that's already there, not what a new one holds as it comes
const SAY_AFTER_MS = 250;

/**
 * A polite live region that says `text` once it's there: once as it mounts, and not again as it
 * renders, for a card that doesn't take the focus, so nothing else says it.
 */
export function SaidOnce({ text }: { text: string }) {
  const [said, setSaid] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setSaid(text), SAY_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [text]);
  return (
    <VisuallyHidden role="status" aria-live="polite">
      {said}
    </VisuallyHidden>
  );
}

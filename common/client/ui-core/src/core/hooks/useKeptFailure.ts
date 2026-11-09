import { useState } from 'react';

/** What `useKeptFailure` reads from a query's result. */
interface Read<E> {
  error: E | null;
  errorUpdatedAt: number;
  isFetching: boolean;
}

/**
 * A query's failure, kept while it reads again, with when it failed. React Query clears the error
 * of a query that has no data yet as it reads again, and puts it back to pending, so a failure
 * shown from `error` goes for the whole read, its retries and their delays included, and its Try
 * again with it, which had the focus: the focus falls to the page, and stays there when the read
 * fails again. Kept, the failure stays until a read succeeds, and Try again keeps the focus.
 */
export function useKeptFailure<E>({
  error,
  errorUpdatedAt,
  isFetching,
}: Read<E>): { error: E | null; failedAt: number } {
  const [kept, setKept] = useState<{ error: E; failedAt: number } | null>(
    null
  );
  // Set as it renders, from the query's result, so the failure never misses a render
  if (error !== null && (kept?.error !== error || kept.failedAt !== errorUpdatedAt)) {
    setKept({ error, failedAt: errorUpdatedAt });
  } else if (error === null && !isFetching && kept !== null) {
    setKept(null);
  }
  if (error !== null) return { error, failedAt: errorUpdatedAt };
  if (isFetching && kept !== null) return kept;
  return { error: null, failedAt: errorUpdatedAt };
}

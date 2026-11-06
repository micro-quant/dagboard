// The precache's concurrency: a release's files are fetched or copied a few at a time.

/** How many files a release's precache fetches or copies at once. */
export const CONCURRENCY = 6;

/**
 * Runs `task` on each item, CONCURRENCY at a time, and rejects with the first error once the
 * tasks started have settled. After a failure it starts no more.
 */
export async function pool<T>(items: readonly T[], task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  let failure: { error: unknown } | undefined;
  const run = async (): Promise<void> => {
    while (!failure && next < items.length) {
      const item = items[next++];
      try {
        await task(item);
      } catch (error) {
        failure ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, run));
  if (failure) {
    throw failure.error;
  }
}

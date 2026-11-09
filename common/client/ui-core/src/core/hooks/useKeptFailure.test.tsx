// @vitest-environment jsdom
// A query's failure stays shown, with its Try again, while the query reads again with retries,
// though React Query clears the error of a query with no data as it reads again; a read that fails
// again shows the new failure, and one that succeeds clears it.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { afterEach, beforeAll, expect, it } from 'vitest';

import { useKeptFailure } from './useKeptFailure.ts';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

it('keeps the failure and its Try again while the query reads again, until a read succeeds', async () => {
  const read = { fails: true, count: 0 };
  function List() {
    const query = useQuery({
      queryKey: ['list'],
      queryFn: async () => {
        read.count += 1;
        if (read.fails) throw new Error(`offline ${read.count}`);
        return ['a', 'b'];
      },
      retry: 1,
      retryDelay: 40,
    });
    const failure = useKeptFailure(query);
    if (failure.error !== null) {
      return (
        <div data-failed-at={failure.failedAt}>
          <p role="alert">{failure.error.message}</p>
          <button onClick={() => void query.refetch()}>Try again</button>
        </div>
      );
    }
    return <p>{query.data === undefined ? 'Reading' : query.data.join(', ')}</p>;
  }

  const container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  act(() =>
    root!.render(
      <QueryClientProvider client={new QueryClient()}>
        <List />
      </QueryClientProvider>
    )
  );
  expect(container.textContent).toBe('Reading');
  await wait(150);
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('offline 2');

  // Reads again, and fails again: Try again stays, with the focus, all the while
  const retry = container.querySelector('button')!;
  retry.focus();
  await act(async () => retry.click());
  await wait(10);
  expect(read.count).toBe(3);
  expect(container.querySelector('button')).toBe(retry);
  expect(document.activeElement).toBe(retry);
  await wait(150);
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('offline 4');
  expect(document.activeElement).toBe(retry);

  read.fails = false;
  await act(async () => retry.click());
  await wait(10);
  expect(container.textContent).toBe('a, b');
});

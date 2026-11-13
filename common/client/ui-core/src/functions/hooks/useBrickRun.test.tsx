// @vitest-environment jsdom
// jsdom provides the browser globals that React reads.
// The brick page's Run, of a saved brick whose stored code the page hasn't read yet, as just after
// a new brick's first save: the run asks the store whether the editor's code is the saved one, so
// it runs the saved brick, with no preview badge, unless the stored code differs.
import { act } from 'react';
import type { FunctionCatalog } from '@microquant/api-core';
import { QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendProvider } from '../../core/backend/BackendProvider.tsx';
import { fakeBackend } from '../../core/backend/fake-backend.ts';
import { queryClient } from '../../core/utils/queryClient.tsx';
import { useBrickRun } from './useBrickRun.ts';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const FUNCTION_ID = 'times21';
const CODE = 'def handle(x: float = 2) -> float: return x * 21';
// A brick of no outputs, whose run answers none, since what's run is what the tests look at
const OUTPUTS: [] = [];
const ANSWER = { outputs: { items: [] } };

let root: Root;

beforeEach(() => {
  root = createRoot(document.createElement('div'));
});

afterEach(() => {
  act(() => root.unmount());
  queryClient.clear();
});

/** Renders the page's runs of `CODE`, whose stored code `isCodeDirty` says differs, or isn't read yet. */
function renderRuns(
  isCodeDirty: boolean | undefined,
  functionCatalog: Partial<FunctionCatalog>
): { current: ReturnType<typeof useBrickRun> } {
  const result = {} as { current: ReturnType<typeof useBrickRun> };
  function HookProbe() {
    result.current = useBrickRun({
      functionId: FUNCTION_ID,
      code: CODE,
      outputs: OUTPUTS,
      isCodeDirty,
      fnEnvironment: '_root.lib/pyodide',
      log: () => undefined,
    });
    return null;
  }
  act(() =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <BackendProvider backend={fakeBackend({ functionCatalog })}>
          <HookProbe />
        </BackendProvider>
      </QueryClientProvider>
    )
  );
  return result;
}

/** Runs once, with no inputs, and waits for the run to end. */
async function runOnce(result: { current: ReturnType<typeof useBrickRun> }) {
  act(() => result.current.run([]));
  await vi.waitFor(async () => {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(result.current.isComputing).toBe(false);
  });
}

describe("a saved brick's Run before the page has read the stored brick", () => {
  it('runs the saved brick, with no preview, when the store has the editor’s code', async () => {
    const run = vi.fn(async () => ANSWER);
    const runCode = vi.fn(async () => ANSWER);
    const result = renderRuns(undefined, {
      get: async () => ({ code: CODE, metadata: { outputs: OUTPUTS } }),
      run,
      runCode,
    } as never);

    await runOnce(result);

    expect(run).toHaveBeenCalledOnce();
    expect(runCode).not.toHaveBeenCalled();
    expect(result.current.previewCode).toBeNull();
  });

  it('runs the editor’s code as a preview when the store has other code', async () => {
    const run = vi.fn(async () => ANSWER);
    const runCode = vi.fn(async () => ANSWER);
    const result = renderRuns(undefined, {
      get: async () => ({ code: 'def handle() -> float: return 0', metadata: { outputs: OUTPUTS } }),
      run,
      runCode,
    } as never);

    await runOnce(result);

    expect(runCode).toHaveBeenCalledOnce();
    expect(run).not.toHaveBeenCalled();
    expect(result.current.previewCode).toBe(CODE);
  });

  it('runs the editor’s code as a preview, without asking the store, once the page knows it differs', async () => {
    const get = vi.fn();
    const runCode = vi.fn(async () => ANSWER);
    const result = renderRuns(true, { get, runCode } as never);

    await runOnce(result);

    expect(get).not.toHaveBeenCalled();
    expect(runCode).toHaveBeenCalledOnce();
    expect(result.current.previewCode).toBe(CODE);
  });
});

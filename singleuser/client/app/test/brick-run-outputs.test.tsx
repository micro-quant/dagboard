// @vitest-environment jsdom
// A brick page's Outputs show the last run's results only: a run whose brick raises, which the
// runtime answers with an error and no outputs, leaves Outputs empty rather than showing the
// results of the run before it as if the failing code had made them. The console's status region
// says how each run ended, for screen readers, which don't hear the console.
import { forwardRef, useImperativeHandle, type PropsWithChildren } from 'react';
import { fromJson } from '@bufbuild/protobuf';
import { FunctionMetadataSchema, FunctionResponseSchema } from '@microquant/contracts/shared/faasd';
import type { RuntimeHost } from '@microquant/monoserver/hosts';
import { describe, expect, it, vi } from 'vitest';
import { click, eventually, giveHosts, openApp } from './app.tsx';

// Vitest picks the node build of react-resizable-panels, which never lays its panels out, and the
// brick's page fails without their sizes. The stand-ins show every panel.
vi.mock('react-resizable-panels', () => ({
  Panel: forwardRef(function Panel({ children }: PropsWithChildren, ref) {
    useImperativeHandle(ref, () => ({
      collapse: () => undefined,
      expand: () => undefined,
      getId: () => '',
      getSize: () => 50,
      isCollapsed: () => false,
      isExpanded: () => true,
      resize: () => undefined,
    }));
    return <div>{children}</div>;
  }),
  PanelGroup: forwardRef(function PanelGroup({ children }: PropsWithChildren, ref) {
    useImperativeHandle(ref, () => ({ getId: () => '', getLayout: () => [], setLayout: () => undefined }));
    return <div>{children}</div>;
  }),
  PanelResizeHandle: () => null,
}));

// The brick's editor shows its code, with no Monaco to load in jsdom
vi.mock('../src/monaco.ts', () => ({ monaco: {} }));
vi.mock('@monaco-editor/react', () => ({
  default: ({ value }: { value?: string }) => <pre data-editor="code">{value}</pre>,
  loader: { config: () => undefined },
}));

// jsdom's elements don't scroll, and the brick's page scrolls its console to the end
HTMLElement.prototype.scrollTo = () => undefined;

const VALUE = 4242;
const RAISED = 'ZeroDivisionError: division by zero';

/** A host whose brick, of one float output, answers `answers` in turn, one per run. */
function hostAnswering(answers: unknown[]): RuntimeHost {
  let runs = 0;
  return {
    workerLimit: 1,
    compute: () => Promise.reject(new Error('no saved brick runs here')),
    computeTmpFn: async () => fromJson(FunctionResponseSchema, answers[runs++] as never),
    extractTmpFnMetadata: async () => fromJson(FunctionMetadataSchema, { outputs: [{ dataType: { scalar: 'FLOAT' } }] }),
    validateSyntax: async () => undefined,
  };
}

const outputs = { outputs: { items: [{ name: '', value: { scalar: { float: VALUE } } }] } };

/** The page's Run, once it may run. */
const run = () =>
  eventually(() => {
    const button = [...document.querySelectorAll('button')].find((it) => it.getAttribute('aria-label') === 'Run' && !it.disabled);
    expect(button, 'Run').toBeDefined();
    return button!;
  });

describe("a brick page's Outputs", () => {
  it('are emptied by a run whose brick raises', async () => {
    giveHosts(new Map([['_root.lib/pyodide', hostAnswering([
      outputs,
      { error: { code: '2', message: RAISED, details: { stacktrace: `Traceback (most recent call last):\n${RAISED}\n`, error_on_line: '3' } } },
    ])]]));
    await openApp('/bricks/_new');

    await click(await run());
    await eventually(() => expect(document.body.textContent).toContain(String(VALUE)));
    await click(await run());
    await eventually(() => expect(document.body.textContent).toContain(RAISED));
    await eventually(() => expect(document.body.textContent).not.toContain(String(VALUE)));
  });

  it('are emptied by a run that answers no results', async () => {
    giveHosts(new Map([['_root.lib/pyodide', hostAnswering([outputs, {}])]]));
    await openApp('/bricks/_new');

    await click(await run());
    await eventually(() => expect(document.body.textContent).toContain(String(VALUE)));
    await click(await run());
    await eventually(() => expect(document.body.textContent).toContain('No results returned'));
    await eventually(() => expect(document.body.textContent).not.toContain(String(VALUE)));
  });
});

describe("a brick page's run status", () => {
  const status = () => document.querySelector('[data-testid="brick-console-status"]');

  it('says that a run completed, and that a run whose brick raises failed, with its error', async () => {
    giveHosts(new Map([['_root.lib/pyodide', hostAnswering([
      outputs,
      { error: { code: '2', message: RAISED, details: { stacktrace: `Traceback (most recent call last):\n${RAISED}\n`, error_on_line: '3' } } },
    ])]]));
    await openApp('/bricks/_new');

    const button = await run();
    // There before the run, as a region a screen reader follows only once it's on the page
    expect(status()?.getAttribute('role')).toBe('status');
    await click(button);
    await eventually(() => expect(status()?.textContent).toMatch(/^Code execution complete \(\d+ms\)\.$/));
    await click(await run());
    await eventually(() => expect(status()?.textContent).toBe(`Run failed: ${RAISED}`));
  });
});

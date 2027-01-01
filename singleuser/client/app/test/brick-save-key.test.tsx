// @vitest-environment jsdom
// Ctrl+S on a brick's page while a save is still under way, as its Save shows: the key does what
// Save does then, which is nothing, rather than send a second save of the brick, whose run on save
// and console lines would come twice.
import { act, forwardRef, useImperativeHandle, type PropsWithChildren } from 'react';
import { fromJson } from '@bufbuild/protobuf';
import { FunctionMetadataSchema, FunctionResponseSchema } from '@microquant/contracts/shared/faasd';
import type { RuntimeHost } from '@microquant/monoserver/hosts';
import { describe, expect, it, vi } from 'vitest';
import { eventually, giveHosts, openApp, store } from './app.tsx';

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

const CODE = 'def handle(x: float = 2) -> float:\n    return x * 21\n';
const INPUTS = [{ name: 'x', spec: { dataType: { scalar: 'FLOAT' } } }];
const OUTPUTS = [{ dataType: { scalar: 'FLOAT' } }];
const ANSWER = { outputs: { items: [{ name: '', value: { scalar: { float: 42 } } }] } };

/** A brick of the user's, saved as the brick page's Save saves it once Python has read it. */
async function saveBrick(name: string) {
  await store.save({
    type: 'mq.faasd.FunctionInfo',
    id: name,
    object: {
      '@type': 'mq.faasd.FunctionInfo',
      metadata: { runtimeEnvId: { org: '_root', bucket: 'lib', name: 'pyodide' }, doc: `The ${name} brick`, kind: '', inputs: INPUTS, outputs: OUTPUTS },
      code: CODE,
    },
  });
}

/** A host whose Python reads each saved brick's code once `release` is called, counting the saves. */
function slowSaves() {
  const waiting: (() => void)[] = [];
  let holding = false;
  let saves = 0;
  const runtime: RuntimeHost = {
    workerLimit: 1,
    compute: () => Promise.reject(new Error('no library brick runs here')),
    computeTmpFn: async () => fromJson(FunctionResponseSchema, ANSWER as never),
    extractTmpFnMetadata: async () => {
      if (holding) {
        saves += 1;
        await new Promise<void>((resolve) => waiting.push(resolve));
      }
      return fromJson(FunctionMetadataSchema, { inputs: INPUTS, outputs: OUTPUTS } as never);
    },
    validateSyntax: async () => undefined,
  };
  giveHosts(new Map([['_root.lib/pyodide', runtime]]));
  return {
    hold: () => (holding = true),
    saves: () => saves,
    release: () => {
      holding = false;
      waiting.splice(0).forEach((resolve) => resolve());
    },
  };
}

/** The page's button labelled `label`, once it's enabled. */
const enabled = (label: string) =>
  eventually(() => {
    const button = [...document.querySelectorAll('button')].find((it) => it.getAttribute('aria-label') === label && !it.disabled);
    expect(button, label).toBeDefined();
    return button!;
  });

/** Presses Ctrl+S on the page, as the editor passes its keys on. */
async function pressSave() {
  await act(async () => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }));
  });
}

const text = () => document.body.textContent ?? '';
const count = (line: string) => text().split(line).length - 1;

describe('Ctrl+S while the brick is saving', () => {
  it('saves the brick once', async () => {
    const saves = slowSaves();
    await openApp('/~');
    await saveBrick('times21');
    await openApp('/bricks/times21');
    await enabled('Save');
    await enabled('Run');

    saves.hold();
    await pressSave();
    await eventually(() => expect(saves.saves()).toBe(1));
    // Save shows the save under way, and takes no press meanwhile
    await eventually(() => {
      const save = [...document.querySelectorAll('button')].find((it) => it.getAttribute('aria-label') === 'Save');
      expect(save?.disabled).toBe(true);
    });

    await pressSave();
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(saves.saves()).toBe(1);

    saves.release();
    await eventually(() => expect(text()).toContain('Save successful'));
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(count('Save successful')).toBe(1);
  });
});

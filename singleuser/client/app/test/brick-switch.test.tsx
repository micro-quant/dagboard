// @vitest-environment jsdom
// The brick page stays mounted from one brick to another, and another brick starts with no run:
// the run going is stopped, and its answer dropped, and the outputs, the console and the inputs
// are the new brick's own. A new brick's first save, which moves the page to the saved brick,
// keeps its run on save and its console, unless the user left before it ended: then it leaves
// them where they went, and a failure shows as a notification. Its Run is off from the save until
// the page shows the saved brick, and its input fields stay, with the user's focus, as it does.
import { act, forwardRef, useImperativeHandle, type PropsWithChildren } from 'react';
import { fromJson, toJson } from '@bufbuild/protobuf';
import { FunctionMetadataSchema, FunctionResponseSchema, type ComputeTmpFnRequest } from '@microquant/contracts/shared/faasd';
import { ValueMapSchema } from '@microquant/contracts/shared/wire_types';
import type { RuntimeHost } from '@microquant/monoserver/hosts';
import { describe, expect, it, vi } from 'vitest';
import { click, eventually, find, giveHosts, openApp, store, typeInto } from './app.tsx';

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
const RESULT = 4242;
const PRINTED = 'printed by the first brick';
const INPUTS = [{ name: 'x', spec: { dataType: { scalar: 'FLOAT' } } }];
const OUTPUTS = [{ dataType: { scalar: 'FLOAT' } }];
const ANSWER = { outputs: { items: [{ name: '', value: { scalar: { float: RESULT } } }] }, logs: [{ type: 'STDOUT', message: PRINTED }] };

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

/** A host whose brick answers ANSWER, at once or once `release` is called, and records each run's request and signal. */
function host({ waits }: { waits: boolean }) {
  const signals: AbortSignal[] = [];
  const requests: ComputeTmpFnRequest[] = [];
  let release: (() => void) | undefined;
  const runtime: RuntimeHost = {
    workerLimit: 1,
    compute: () => Promise.reject(new Error('no library brick runs here')),
    computeTmpFn: async (request, signal) => {
      signals.push(signal);
      requests.push(request);
      if (waits) await new Promise<void>((resolve) => (release = resolve));
      return fromJson(FunctionResponseSchema, ANSWER as never);
    },
    extractTmpFnMetadata: async () => fromJson(FunctionMetadataSchema, { inputs: INPUTS, outputs: OUTPUTS } as never),
    validateSyntax: async () => undefined,
  };
  giveHosts(new Map([['_root.lib/pyodide', runtime]]));
  return { signals, requests, release: () => release?.() };
}

/** The page's button labelled `label`, once it's enabled. */
const enabled = (label: string) =>
  eventually(() => {
    const button = [...document.querySelectorAll('button')].find((it) => it.getAttribute('aria-label') === label && !it.disabled);
    expect(button, label).toBeDefined();
    return button!;
  });

// The brick's one input, x, whose field the Inputs panel shows
const xInput = () => document.querySelector<HTMLInputElement>('.mantine-TextInput-input');
const text = () => document.body.textContent ?? '';

/** Opens `second` from the page of the first brick, as a link in the app does. */
async function goTo(router: Awaited<ReturnType<typeof openApp>>['router'], second: string) {
  await act(async () => {
    await router.navigate({ to: `/bricks/${second}` } as never);
  });
  await eventually(() => expect(router.state.location.pathname).toBe(`/bricks/${second}`));
}

describe('opening another brick from a brick page', () => {
  it('stops the run going, and shows neither its answer nor its logs', async () => {
    const runs = host({ waits: true });
    await openApp('/~');
    await saveBrick('times21');
    await saveBrick('plus21');
    const { router } = await openApp('/bricks/times21');
    await click(await enabled('Run'));
    await eventually(() => expect(runs.signals).toHaveLength(1));
    await enabled('Stop');

    await goTo(router, 'plus21');
    await eventually(() => expect(runs.signals[0].aborted).toBe(true));
    await enabled('Run');
    runs.release();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    await eventually(() => expect(text()).not.toContain(String(RESULT)));
    expect(text()).not.toContain(PRINTED);
    expect(text()).not.toContain('Executing code');
  });

  it("starts with no outputs or console of the last brick's run, and with its own input values", async () => {
    host({ waits: false });
    await openApp('/~');
    await saveBrick('times21');
    await saveBrick('plus21');
    const { router } = await openApp('/bricks/times21');
    const input = await eventually(() => {
      expect(xInput()).not.toBeNull();
      return xInput()!;
    });
    await typeInto(input, '5');
    await eventually(() => expect(xInput()?.value).toBe('5'));
    await click(await enabled('Run'));
    await eventually(() => expect(text()).toContain(String(RESULT)));
    expect(text()).toContain(PRINTED);

    await goTo(router, 'plus21');
    await eventually(() => expect(text()).not.toContain(String(RESULT)));
    expect(text()).not.toContain(PRINTED);
    await eventually(() => expect(xInput()?.value).toBe(''));
  });
});

describe("a new brick's first save", () => {
  it('keeps its console and runs the saved brick on the page it moves to', async () => {
    const runs = host({ waits: false });
    const { router } = await openApp('/bricks/_new');
    await click(await enabled('Run'));
    await eventually(() => expect(text()).toContain(String(RESULT)));
    await eventually(() => expect(runs.signals).toHaveLength(1));

    await click(await enabled('Save'));
    const dialog = await eventually(() => {
      const found = [...document.querySelectorAll('[role="dialog"]')].find((it) => it.textContent?.includes('Save Logic Brick'));
      expect(found).toBeDefined();
      return found!;
    });
    const name = dialog.querySelector<HTMLInputElement>('input:not([type="hidden"]):not([readonly])')!;
    await typeInto(name, 'saved21');
    await click([...dialog.querySelectorAll('button')].find((it) => it.textContent === 'Save' && !it.disabled)!);

    await eventually(() => expect(router.state.location.pathname).toBe('/bricks/saved21'));
    await eventually(() => expect(text()).toContain('Save successful'));
    expect(text()).toContain('Executing code (not saved)');
  });

  /** A host whose Python reads a brick's code once `release` is called, or refuses it with `refusal`. */
  function slowSaves(refusal?: string) {
    const waiting: (() => void)[] = [];
    const held = () =>
      new Promise<void>((resolve) => waiting.push(resolve)).then(() => {
        if (refusal !== undefined) throw new Error(refusal);
      });
    let holding = false;
    const runtime: RuntimeHost = {
      workerLimit: 1,
      compute: () => Promise.reject(new Error('no library brick runs here')),
      computeTmpFn: async () => fromJson(FunctionResponseSchema, ANSWER as never),
      extractTmpFnMetadata: async () => {
        if (holding) await held();
        return fromJson(FunctionMetadataSchema, { outputs: OUTPUTS } as never);
      },
      validateSyntax: async () => {
        if (holding) await held();
      },
    };
    giveHosts(new Map([['_root.lib/pyodide', runtime]]));
    return {
      hold: () => (holding = true),
      held: () => waiting.length > 0,
      release: () => {
        holding = false;
        waiting.splice(0).forEach((resolve) => resolve());
      },
    };
  }

  /** Saves the new brick's page as `name`, from its save dialog. */
  async function saveAs(name: string) {
    await click(await enabled('Save'));
    const dialog = await eventually(() => {
      const found = [...document.querySelectorAll('[role="dialog"]')].find((it) => it.textContent?.includes('Save Logic Brick'));
      expect(found).toBeDefined();
      return found!;
    });
    await typeInto(dialog.querySelector<HTMLInputElement>('input:not([type="hidden"]):not([readonly])')!, name);
    await click([...dialog.querySelectorAll('button')].find((it) => it.textContent === 'Save' && !it.disabled)!);
  }

  it('leaves the user on the page they went to before it ended', async () => {
    const saves = slowSaves();
    const { router } = await openApp('/bricks/_new');
    await enabled('Run');
    saves.hold();
    await saveAs('saved21');
    await eventually(() => expect(saves.held()).toBe(true));

    await act(async () => {
      await router.navigate({ to: '/dagboards' } as never);
    });
    await eventually(() => expect(router.state.location.pathname).toBe('/dagboards'));
    saves.release();
    // The save still saves the brick
    await eventually(async () => expect(await store.list('mq.faasd.FunctionInfo')).toHaveLength(1));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(router.state.location.pathname).toBe('/dagboards');
  });

  it('says it failed in a notification once the user left', async () => {
    const saves = slowSaves('invalid syntax (<string>, line 3)');
    const { router } = await openApp('/bricks/_new');
    await enabled('Run');
    saves.hold();
    await saveAs('saved21');
    await eventually(() => expect(saves.held()).toBe(true));

    await act(async () => {
      await router.navigate({ to: '/dagboards' } as never);
    });
    saves.release();
    const notification = await find('.mantine-Notification-root');
    expect(notification.textContent).toContain("Couldn't save the Logic Brick");
    expect(router.state.location.pathname).toBe('/dagboards');
  });

  it("keeps Run off from the save until the page shows the saved brick, whose Run then runs it", async () => {
    host({ waits: false });
    // The router reads the saved brick before it shows its page, at the saved brick's address
    // already: once the save is done, that read waits here until the test lets it go on
    const reads = { saved: false, waiting: [] as (() => void)[] };
    const { router } = await openApp('/bricks/_new', (_router, backend) => {
      const catalog = backend.functionCatalog;
      const saveTemp = catalog.saveTemp.bind(catalog);
      const get = catalog.get.bind(catalog);
      catalog.saveTemp = (...args) => saveTemp(...args).finally(() => (reads.saved = true));
      catalog.get = async (id) => {
        if (reads.saved) await new Promise<void>((resolve) => reads.waiting.push(resolve));
        return get(id);
      };
    });
    const run = () => [...document.querySelectorAll('button')].find((it) => ['Run', 'Stop'].includes(it.getAttribute('aria-label') ?? ''));
    await eventually(() => expect(run()?.getAttribute('aria-disabled')).toBeNull());
    await saveAs('saved21');

    await eventually(() => expect(reads.waiting.length).toBeGreaterThan(0));
    expect(router.state.location.pathname).toBe('/bricks/saved21');
    // The page still edits the new brick, which a run would preview, and the saved brick's page
    // may turn Run off a moment later, to check its code: Run says why it waits, and a click does nothing
    expect(run()?.getAttribute('aria-disabled')).toBe('true');
    expect(text()).toContain('Opening the saved Logic Brick');
    await click(run()!);
    expect(text()).not.toContain('Executing code');

    reads.saved = false;
    act(() => reads.waiting.splice(0).forEach((resolve) => resolve()));
    await eventually(() => expect(run()?.getAttribute('aria-disabled')).toBeNull());
    await click(run()!);
    await eventually(() => expect(text()).toContain(String(RESULT)));
    expect(text()).toContain('Executing code...');
  });

  it('keeps the input field the user is in as the page shows the saved brick, so what they type there runs', async () => {
    const runs = host({ waits: false });
    const reads = { saved: false, waiting: [] as (() => void)[] };
    const { router } = await openApp('/bricks/_new', (_router, backend) => {
      const catalog = backend.functionCatalog;
      const saveTemp = catalog.saveTemp.bind(catalog);
      const get = catalog.get.bind(catalog);
      catalog.saveTemp = (...args) => saveTemp(...args).finally(() => (reads.saved = true));
      catalog.get = async (id) => {
        if (reads.saved) await new Promise<void>((resolve) => reads.waiting.push(resolve));
        return get(id);
      };
    });
    const run = () => [...document.querySelectorAll('button')].find((it) => ['Run', 'Stop'].includes(it.getAttribute('aria-label') ?? ''));
    await eventually(() => expect(run()?.getAttribute('aria-disabled')).toBeNull());
    // x's own field, as the save dialog's name field stays a moment as it closes
    const x = () => document.querySelector<HTMLInputElement>('input[data-tour="form-x"]');
    await typeInto(x()!, '3');
    await saveAs('typed21');
    await eventually(() => expect(reads.waiting.length).toBeGreaterThan(0));
    expect(router.state.location.pathname).toBe('/bricks/typed21');

    // The user goes to the field at the saved brick's address, while the page still opens it
    const field = x()!;
    act(() => field.focus());
    reads.saved = false;
    act(() => reads.waiting.splice(0).forEach((resolve) => resolve()));
    await eventually(() => expect(run()?.getAttribute('aria-disabled')).toBeNull());

    // The field is still the one they're in, and takes what they type next
    expect(x()).toBe(field);
    expect(document.activeElement).toBe(field);
    await typeInto(document.activeElement as HTMLInputElement, '7');
    await click(run()!);
    await eventually(() => expect(runs.requests).toHaveLength(1));
    expect(toJson(ValueMapSchema, runs.requests[0].inputs!)).toEqual({ items: [{ name: 'x', value: { scalar: { float: 7 } } }] });
  });
});

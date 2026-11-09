// @vitest-environment jsdom
// A node's inputs in its editor: each switch between a link and a fixture has an info icon
// that says which is which, and a series' or a table's fixture says what its columns hold.
import { act, forwardRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import InputSlotConnector from './InputConnector.tsx';

// Iconify fetches icons over the network, so an icon is an empty svg
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return <svg />;
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  window.matchMedia = vi.fn((query: string) => ({
    matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  }));
  vi.stubGlobal('ResizeObserver', class {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const INPUTS = [
  { name: 'ticker', type: 'str', container: 'scalar', fixtureValue: 'AAPL' },
  { name: 'ts', type: 'float', container: 'series' },
  { name: 'positions', type: 'unknown', container: 'dataframe' },
] as unknown as NamedVariable[];

async function draw() {
  const node = { type: 'function', functionId: 'f', inputs: INPUTS, outputs: [], settings: [] } as unknown as NodeType;
  await act(async () =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <InputSlotConnector
            nodeId={1}
            node={node}
            nodesById={{ 1: node }}
            nodeAliases={{}}
            edges={[]}
            onModifyNode={vi.fn()}
            onAddEdge={vi.fn()}
            onRemoveEdge={vi.fn()}
            errorsMap={{}}
            onFieldValidationChange={vi.fn()}
            validateField={() => null}
          />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
}

describe("a node's inputs", () => {
  it('have an info icon by each switch, whose text says what on and off mean', async () => {
    await draw();
    const infos = container.querySelectorAll<HTMLElement>('[data-testid="reference-toggle-info"]');
    expect(infos).toHaveLength(INPUTS.length);
    const info = infos[0]!;
    expect(info.getAttribute('aria-label')).toBe('More about linked and fixed inputs');
    const description = document.getElementById(info.getAttribute('aria-describedby')!);
    expect(description?.textContent).toBe(
      "On, the input takes its value from another brick's or widget's output, which you pick in its list. Off, it takes a fixed value that you enter, the same on every run."
    );
  });

  it("say what a series' and a table's fixed columns hold, and nothing for a single value", async () => {
    await draw();
    const hints = [...container.querySelectorAll('[data-testid="fixture-table-hint"]')].map((hint) => hint.textContent);
    expect(hints).toEqual([
      'A fixed series: its index columns, such as timestamp and id, label each row, and its value column holds the values.',
      'A fixed table: its index column, such as id, labels each row, and its other columns, such as value, hold the values.',
    ]);
  });
});

const WITH_DEFAULTS = [
  { name: 'window', type: 'int', container: 'scalar', defaultValue: 20 },
  { name: 'threshold', type: 'float', container: 'scalar', defaultValue: 0.5 },
  { name: 'field', type: 'str', container: 'scalar', defaultValue: 'close' },
  { name: 'count', type: 'int', container: 'scalar' },
] as unknown as NamedVariable[];

// A node whose inputs all have an output to link to on the dagboard, so each opens linked,
// and whose editor keeps the node the connector hands back, as the editor does.
async function drawLinked(errorsMap: Record<string, string | null> = {}) {
  const source = {
    type: 'function',
    functionId: 'source',
    inputs: [],
    outputs: [
      { name: 'i', type: 'int', container: 'scalar' },
      { name: 'f', type: 'float', container: 'scalar' },
      { name: 's', type: 'str', container: 'scalar' },
    ],
    settings: [],
  } as unknown as NodeType;
  let current = { type: 'function', functionId: 'f', inputs: WITH_DEFAULTS, outputs: [], settings: [] } as unknown as NodeType;
  const onFieldValidationChange = vi.fn();
  function Editor() {
    const [node, setNode] = useState(current);
    return (
      <InputSlotConnector
        nodeId={2}
        node={node}
        nodesById={{ 1: source, 2: node }}
        nodeAliases={{}}
        edges={[]}
        onModifyNode={(updated) => {
          current = updated;
          setNode(updated);
        }}
        onAddEdge={vi.fn()}
        onRemoveEdge={vi.fn()}
        errorsMap={errorsMap}
        onFieldValidationChange={onFieldValidationChange}
        validateField={() => null}
      />
    );
  }
  await act(async () =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <Editor />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
  const switches = () => [...container.querySelectorAll<HTMLInputElement>('input[aria-label="Toggle reference mode"]')];
  const toggleAll = async () => {
    for (const toggle of switches()) {
      await act(async () => toggle.click());
    }
  };
  return { node: () => current, switches, toggleAll, onFieldValidationChange };
}

describe("a node's linked input switched to fixed", () => {
  it("keeps no fixture when it has a default, so its field shows the brick's default", async () => {
    const editor = await drawLinked();
    expect(editor.switches().map((toggle) => toggle.checked)).toEqual([true, true, true, true]);
    await editor.toggleAll();
    expect(editor.switches().map((toggle) => toggle.checked)).toEqual([false, false, false, false]);
    expect(editor.node().inputs.map((input) => input.fixtureValue)).toEqual([undefined, undefined, undefined, 0]);
    const shown = [...container.querySelectorAll<HTMLInputElement>('input:not([type="checkbox"])')].map((field) => field.value);
    expect(shown).toEqual(['20', '0.5', 'close', '0']);
  });

  it('clears the error its field had, so the editor can save again', async () => {
    const editor = await drawLinked({ window: 'A bad value', threshold: null });
    await editor.toggleAll();
    expect(editor.onFieldValidationChange.mock.calls).toEqual([['window', null]]);
  });
});

// A node whose inputs have nothing to link to, so each opens fixed, and whose editor keeps the
// node the connector hands back, as the editor does.
async function drawFixed() {
  let current = { type: 'function', functionId: 'f', inputs: WITH_DEFAULTS, outputs: [], settings: [] } as unknown as NodeType;
  function Editor() {
    const [node, setNode] = useState(current);
    return (
      <InputSlotConnector
        nodeId={1}
        node={node}
        nodesById={{ 1: node }}
        nodeAliases={{}}
        edges={[]}
        onModifyNode={(updated) => {
          current = updated;
          setNode(updated);
        }}
        onAddEdge={vi.fn()}
        onRemoveEdge={vi.fn()}
        errorsMap={{}}
        onFieldValidationChange={vi.fn()}
        validateField={() => null}
      />
    );
  }
  await act(async () =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <Editor />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
  const field = (label: string) =>
    [...container.querySelectorAll<HTMLInputElement>('input:not([type="checkbox"])')].find((input) =>
      document.querySelector(`label[for="${input.id}"]`)?.textContent?.startsWith(label)
    )!;
  const type = async (label: string, text: string) => {
    const input = field(label);
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setValue.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const fixture = (name: string) => current.inputs.find((input) => input.name === name)!.fixtureValue;
  return { field, type, fixture };
}

describe("a node's fixed number input cleared", () => {
  it('with a default, keeps no fixture, so a run uses the default, and shows the default as its placeholder', async () => {
    const editor = await drawFixed();
    for (const [name, shown] of [['window', '20'], ['threshold', '0.5']] as const) {
      expect(editor.field(name).value).toBe(shown);
      await editor.type(name, '7');
      expect(editor.fixture(name)).toBe(7);
      await editor.type(name, '');
      expect(editor.fixture(name)).toBeUndefined();
      expect(editor.field(name).value).toBe('');
      expect(editor.field(name).placeholder).toBe(shown);
      await editor.type(name, '3');
      expect(editor.fixture(name)).toBe(3);
      expect(editor.field(name).value).toBe('3');
    }
  });

  it('without a default, shows empty', async () => {
    const editor = await drawFixed();
    await editor.type('count', '');
    expect(editor.field('count').value).toBe('');
  });
});

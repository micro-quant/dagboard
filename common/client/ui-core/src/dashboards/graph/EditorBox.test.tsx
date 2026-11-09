// @vitest-environment jsdom
// The graph looks the same in view and edit mode: the editor's box is the read-only graph's
// in the full view, with the same colour for each kind of box and each run state, and adds only its
// edit button and the handles that connect.
import { act, type ReactNode } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NodeRunState } from '../providers/DagboardProvider/utils/runProgress.ts';
import EditorBox from './EditorBox.tsx';
import type { BoxData } from './graph-model.ts';
import { boxKindOf, kindColor, type BoxKind } from './box-kind.ts';
import RuntimeBox from './RuntimeBox.tsx';

vi.mock('../hooks/useWidgetContextMenu.tsx', () => ({
  default: () => () => undefined,
}));
vi.mock('./EditNodeButton.tsx', () => ({
  EditNodeButton: () => <button type="button">Edit</button>,
}));
// Each icon as the colour it's drawn in, where Iconify would fetch it over the network
vi.mock('@microquant/ui-kit/core/custom/CustomIcon.tsx', () => ({
  default: ({ color }: { color?: string }) => (
    <i data-testid="icon" data-color={color} />
  ),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function slot(name: string): NamedVariable {
  return { name, type: 'int', container: 'scalar' } as NamedVariable;
}

const NODES: Record<BoxKind, Pick<BoxData, 'nodeType' | 'brickKind'>> = {
  inputWidget: { nodeType: 'inputWidget' },
  function: { nodeType: 'function', brickKind: 'logic' },
  link: { nodeType: 'function', brickKind: 'link' },
  vizWidget: { nodeType: 'vizWidget' },
};

/** A box of `kind`, in the full view, with two inputs and an output, in `runState` */
function boxData(
  kind: BoxKind,
  runState: NodeRunState | undefined,
  readOnly: boolean
): BoxData {
  const { nodeType, brickKind } = NODES[kind];
  const inputs = [slot('a'), slot('b')];
  const outputs = [slot('out')];
  const node = {
    type:
      nodeType === 'function'
        ? 'function'
        : nodeType === 'inputWidget'
          ? 'inpWidget'
          : 'vizWidget',
    functionId: 'acme.fns/f',
    subType: 'text',
    label: 'Prices',
    inputs,
    outputs,
  } as unknown as NodeType;
  return {
    label: '1 f',
    subtype: 'text',
    description: '',
    targets: inputs,
    sources: outputs,
    nodeType,
    brickKind,
    nodeId: 1,
    runState,
    node,
    selectableSlots: { inputs: [], outputs: [] },
    readOnly,
    compact: false,
  };
}

describe("the editor's box and the read-only graph's", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.matchMedia = vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const render = (children: ReactNode) => {
    act(() =>
      root.render(
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>{children}</MantineEmotionProvider>
        </MantineProvider>
      )
    );
    return container.querySelector<HTMLElement>("[data-tour='graph-node']")!;
  };
  // What a box is drawn with: its border and tint, its corners and size, and its icon's colour
  const looks = (box: HTMLElement) => ({
    border: box.style.border,
    background: box.style.backgroundImage,
    radius: box.style.borderRadius,
    size: [box.style.width, box.style.height],
    icon: box.querySelector<HTMLElement>("[data-testid='icon']")?.dataset.color,
    text: box.textContent,
  });

  const KINDS: BoxKind[] = ['inputWidget', 'function', 'link', 'vizWidget'];
  const STATES: (NodeRunState | undefined)[] = [
    undefined,
    'done',
    'queued',
    'failed',
    'cancelled',
  ];

  it.each(KINDS)(
    "draws a box of each kind, %s, with the same colour token in both, its kind's, in every run state",
    (kind) => {
      for (const state of STATES) {
        const runtime = looks(
          render(
            <RuntimeBox data={boxData(kind, state, true)} handle={() => null} />
          )
        );
        const editor = looks(
          render(
            <EditorBox
              data={boxData(kind, state, false)}
              connectable
              handle={() => null}
            />
          )
        );
        // The editor adds its edit button, at the end of the head, and nothing else
        expect(editor.text).toBe(runtime.text?.replace('a*b*out', 'Edita*b*out'));
        expect({ ...editor, text: runtime.text }).toEqual(runtime);
        expect(runtime.icon).toBe(kindColor(kind));
        expect(boxKindOf(NODES[kind])).toBe(kind);
      }
    }
  );

  it('gives the editor a handle on each slot, in its row, which connects', () => {
    const places: unknown[] = [];
    render(
      <EditorBox
        data={boxData('function', undefined, false)}
        connectable
        handle={({ type, slot, connectable, style }) => {
          places.push({ type, slot, connectable, top: style.top });
          return null;
        }}
      />
    );
    const runtime: unknown[] = [];
    render(
      <RuntimeBox
        data={boxData('function', undefined, true)}
        handle={({ type, slot, top }) => {
          runtime.push({ type, slot, connectable: true, top });
          return null;
        }}
      />
    );
    expect(places).toEqual(runtime);
    expect(places).toHaveLength(3);
  });
});

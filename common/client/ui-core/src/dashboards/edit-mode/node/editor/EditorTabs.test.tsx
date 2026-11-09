// @vitest-environment jsdom
// The node editor's tabs keep the hidden ones' fields as they are, but the CSS tab's code editor
// can't be hidden and shown again, so it goes when another tab shows and comes back new.
import { act, useEffect, useRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { OutputAlias } from '../node-edits.ts';
import { EditorTabs } from './EditorTabs.tsx';
import type { NodeView } from './node-view.ts';
import type { FieldErrors } from './useFieldErrors.ts';
import type { NodeEdits } from './useNodeEdits.ts';

// The code editors made and the errors they threw
const editors = vi.hoisted(() => ({ made: 0, errors: [] as string[] }));

// Monaco loads from a CDN, so the editor is a stand-in that behaves as @monaco-editor/react's
// does: it makes its editor once, keeps it in a ref, and disposes of it as its effects are cleaned
// up, so running its effects again uses an editor already disposed of
vi.mock('@monaco-editor/react', () => ({
  Editor: function Editor() {
    const editor = useRef<{ disposed: boolean } | null>(null);
    useEffect(() => {
      if (editor.current === null) {
        editor.current = { disposed: false };
        editors.made += 1;
      } else if (editor.current.disposed) {
        editors.errors.push('used a disposed editor');
      }
      return () => {
        editor.current!.disposed = true;
      };
    }, []);
    return <div data-testid="code-editor" />;
  },
}));

// Monaco's loader is ready at once
vi.mock('../../../../functions/components/editor/useMonacoLoader.ts', () => ({
  useMonacoLoader: () => 'ready',
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  // Mantine reads the preferred color scheme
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
  editors.made = 0;
  editors.errors = [];
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

// A widget with one output and CSS, which the editor shows in the Outputs and CSS tabs
const node = {
  id: 1,
  type: 'input',
  subType: 'Text',
  inputs: [],
  outputs: [{ name: 'Text', type: 'str', container: 'scalar' }],
  settings: [{ name: 'CSS', type: 'css', container: 'scalar', value: '' }],
} as unknown as NodeType;

const view = {
  title: 'Text',
  icon: 'tabler:abc',
  label: undefined,
  isUnknownWidget: false,
  widget: undefined,
  tabSettings: [],
  cssInfo: undefined,
  tabs: { inputs: false, outputs: true, settings: false, css: true, first: 'outputs' },
} as NodeView;

const outputsWithAlias = [
  { output: node.outputs![0]!, alias: '', error: null },
] as unknown as OutputAlias[];

function renderTabs() {
  act(() =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <EditorTabs
            nodeId={1}
            view={view}
            edits={{ node, setNode: vi.fn(), setAlias: vi.fn(), setCss: vi.fn() } as unknown as NodeEdits}
            errors={{} as FieldErrors}
            outputsWithAlias={outputsWithAlias}
            nodesById={{ 1: node }}
            nodeAliases={{}}
          />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
}

function showTab(name: string) {
  const tab = [...container.querySelectorAll<HTMLElement>('[role=tab]')].find(
    (element) => element.textContent === name
  )!;
  act(() => tab.click());
}

test('the CSS tab shows a new code editor each time it shows again', () => {
  renderTabs();

  showTab('CSS');
  expect(container.querySelector('[data-testid=code-editor]')).not.toBeNull();
  showTab('Outputs');
  expect(container.querySelector('[data-testid=code-editor]')).toBeNull();
  showTab('CSS');

  expect(editors.errors).toEqual([]);
  expect(editors.made).toBe(2);
  expect(container.querySelector('[data-testid=code-editor]')).not.toBeNull();
});

test('a hidden tab other than the CSS one keeps its fields', () => {
  renderTabs();

  showTab('CSS');

  expect(container.querySelector('input')).not.toBeNull();
});

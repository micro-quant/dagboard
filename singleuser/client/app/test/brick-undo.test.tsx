// @vitest-environment jsdom
// A brick's code editor stays from one brick to another, and Undo in a brick never brings back
// the brick shown before it. The stand-in editor keeps one model as Monaco's React wrapper does: it
// takes a new value as an undoable edit, and its model's setValue starts the undo history again.
import { act, forwardRef, useEffect, useImperativeHandle, useRef, type PropsWithChildren } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { eventually, openApp, store } from './app.tsx';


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

// The one model of the stand-in editor: its code, the code each edit replaced, and the page's onChange
const model = vi.hoisted(() => ({
  value: '',
  history: [] as string[],
  onChange: undefined as undefined | ((value: string) => void),
}));

/** Ctrl/⌘+Z in the editor: the code before its last edit, which the page then reads. */
function undo() {
  const before = model.history.pop();
  if (before === undefined) return;
  model.value = before;
  model.onChange?.(before);
}

vi.mock('../src/monaco.ts', () => ({ monaco: {} }));
vi.mock('@monaco-editor/react', () => ({
  default: function Editor({
    value = '',
    onChange,
    onMount,
  }: {
    value?: string;
    onChange?: (value: string) => void;
    onMount?: (editor: unknown, monaco: unknown) => void;
  }) {
    model.onChange = onChange;
    const mounted = useRef(false);
    if (!mounted.current) {
      model.value = value;
      model.history = [];
    }
    // A value from the page is an edit, as the wrapper's executeEdits is, which Undo reverts
    useEffect(() => {
      if (mounted.current && value !== model.value) {
        model.history.push(model.value);
        model.value = value;
      }
    }, [value]);
    useEffect(() => {
      mounted.current = true;
      onMount?.(
        {
          getModel: () => ({
            setValue: (next: string) => {
              model.value = next;
              model.history = [];
              model.onChange?.(next);
            },
            detectIndentation: () => undefined,
          }),
          addAction: () => ({ dispose: () => undefined }),
          createContextKey: () => ({ set: () => undefined }),
          createDecorationsCollection: () => ({ clear: () => undefined, set: () => undefined }),
        },
        {
          languages: {
            registerCompletionItemProvider: () => ({ dispose: () => undefined }),
            CompletionItemKind: { Function: 1 },
            CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
          },
          editor: {
            defineTheme: () => undefined,
            setTheme: () => undefined,
            setModelMarkers: () => undefined,
            onDidChangeMarkers: () => ({ dispose: () => undefined }),
          },
          MarkerSeverity: { Warning: 4 },
          KeyMod: { Alt: 512 },
          KeyCode: { F1: 59 },
          Range: class {},
        }
      );
      // The wrapper calls onMount once, as the editor mounts
    }, []); // eslint-disable-line react-hooks/exhaustive-deps
    return <pre data-editor="code">{value}</pre>;
  },
  loader: { config: () => undefined },
}));

// jsdom's elements don't scroll, and the brick's page scrolls its console to the end
HTMLElement.prototype.scrollTo = () => undefined;

const TIMES = 'def handle(x: float = 2) -> float:\n    return x * 21\n';
const PLUS = 'def handle(x: float = 2) -> float:\n    return x + 21\n';

const editorCode = () => document.querySelector('pre[data-editor="code"]')?.textContent;

/** Saves a brick of the user's, as the brick page's Save does once Python has read it. */
async function saveBrick(name: string, code: string) {
  await store.save({
    type: 'mq.faasd.FunctionInfo',
    id: name,
    object: { '@type': 'mq.faasd.FunctionInfo', metadata: { doc: `The ${name} brick`, kind: '' }, code },
  });
}

/** Whether a reload or a closed tab would ask first, as it does with unsaved code. */
function asksOnLeaving() {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

describe("a brick's Undo", () => {
  it('never brings back the code of the brick shown before, in the editor the page keeps', async () => {
    await openApp('/~');
    await saveBrick('times21', TIMES);
    await saveBrick('plus21', PLUS);
    const { router } = await openApp('/bricks/times21');
    await eventually(() => expect(editorCode()).toBe(TIMES));

    await act(async () => router.history.push('/bricks/plus21'));
    await eventually(() => expect(editorCode()).toBe(PLUS));
    await act(async () => undo());
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(editorCode()).toBe(PLUS);
    expect(asksOnLeaving()).toBe(false);
  });

  it("goes back from a new brick's other kind to nothing of the kind before", async () => {
    const { router } = await openApp('/bricks/_new');
    await eventually(() => expect(editorCode()).toContain('def handle'));
    const logic = editorCode();
    await act(async () => router.history.push('/bricks/_new?kind=link'));
    await eventually(() => expect(editorCode()).toContain("brick_kind = 'link'"));
    const link = editorCode();
    await act(async () => undo());
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(editorCode()).toBe(link);
    expect(editorCode()).not.toBe(logic);
  });
});

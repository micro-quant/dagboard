// @vitest-environment jsdom
// The brick page's Save and Run keys right after an edit: each edit has the code checked, which
// Save and Run wait for, and a key pressed meanwhile acts once the check is done, rather than being
// lost. The stand-in editor takes an edit as Monaco's React wrapper does, through the page's onChange.
import { act, forwardRef, useEffect, useImperativeHandle, useRef, type PropsWithChildren } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { eventually, openApp } from './app.tsx';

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

const editorCode = () => document.querySelector('pre[data-editor="code"]')?.textContent;

/** Types at the end of the code, as an edit in the editor does. */
async function type(text: string) {
  await act(async () => {
    model.history.push(model.value);
    model.value += text;
    model.onChange?.(model.value);
  });
}

/** Presses Ctrl and `key` on the page, as the editor passes its keys on. */
async function pressCtrl(key: string, code?: string) {
  await act(async () => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key, code, ctrlKey: true, bubbles: true, cancelable: true }));
  });
}

const saveDialog = () => [...document.querySelectorAll('[role="dialog"]')].find((it) => it.textContent?.includes('Save Logic Brick'));

describe("the brick page's keys right after an edit", () => {
  it('opens the save dialog once the code is checked, for Ctrl+S pressed at once', async () => {
    await openApp('/bricks/_new');
    await eventually(() => expect(editorCode()).toContain('def handle'));

    await type('\n# more');
    await pressCtrl('s');
    await eventually(() => expect(saveDialog()).toBeDefined(), 5000);
  });

  it("saves with Ctrl+S on a layout whose letters aren't Latin, where the key types ы", async () => {
    await openApp('/bricks/_new');
    await eventually(() => expect(editorCode()).toContain('def handle'));

    await type('\n# more');
    await pressCtrl('ы', 'KeyS');
    await eventually(() => expect(saveDialog()).toBeDefined(), 5000);
  });
});

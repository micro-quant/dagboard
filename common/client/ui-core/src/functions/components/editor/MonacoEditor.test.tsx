// @vitest-environment jsdom
// jsdom provides the browser globals that React and Mantine read.
import { act, useEffect } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import type { Backend } from '@microquant/api-core';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addLanguage, chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';

import { BackendProvider } from '../../../core/backend/BackendProvider.tsx';
import { fakeBackend } from '../../../core/backend/fake-backend.ts';
import MonacoEditor, { editorColumn } from './MonacoEditor.tsx';

// What the stand-in editor was last given, and the markers MonacoEditor set on it
const editorView = vi.hoisted(() => ({
  language: undefined as string | undefined,
  loading: undefined as unknown,
  // The code the editor was last given
  value: '',
  actions: [] as string[],
  markers: [] as unknown[],
  // What listens for a change to the markers, as Monaco's onDidChangeMarkers
  markerListeners: [] as ((resources: unknown[]) => void)[],
  // The actions as added, the context keys made, and the completion provider
  descriptors: [] as { id: string; label: string; precondition?: string; keybindings?: number[]; run: (editor: unknown) => void }[],
  keys: {} as Record<string, boolean>,
  // The code each setValue on the editor's model wrote, which starts its undo history again
  setValues: [] as string[],
  // Each time the model detected its indentation: the code then, and the fallback it was given
  detections: [] as { code: string; insertSpaces: boolean; tabSize: number }[],
  // The ids of the actions, and the completion provider, disposed since they were added
  disposed: [] as string[],
  model: undefined as unknown,
  provider: undefined as
    | undefined
    | { provideCompletionItems: (model: unknown, position: unknown) => { suggestions: { documentation?: unknown; insertText: string }[] } },
}));

// Monaco loads from a CDN, so the editor is a stand-in that mounts with just what MonacoEditor calls
vi.mock('@monaco-editor/react', () => ({
  default: function Editor({
    onMount,
    language,
    loading,
    value,
  }: {
    onMount: (editor: unknown, monaco: unknown) => void;
    language?: string;
    loading?: unknown;
    value?: string;
  }) {
    editorView.language = language;
    editorView.loading = loading;
    editorView.value = value ?? '';
    useEffect(() => {
      // The editor's own model, the same each time it's asked for
      const model = {
        uri: { toString: () => 'inmemory://model/1' },
        setValue: (value: string) => editorView.setValues.push(value),
        detectIndentation: (insertSpaces: boolean, tabSize: number) =>
          editorView.detections.push({ code: editorView.value, insertSpaces, tabSize }),
        getLineCount: () => editorView.value.split('\n').length,
        getLineContent: (line: number) => editorView.value.split('\n')[line - 1]!,
      };
      editorView.model = model;
      onMount(
        {
          getModel: () => model,
          addAction: (descriptor: (typeof editorView.descriptors)[number]) => {
            editorView.actions.push(descriptor.label);
            editorView.descriptors.push(descriptor);
            return { dispose: () => editorView.disposed.push(descriptor.id) };
          },
          createContextKey: (key: string, value: boolean) => {
            editorView.keys[key] = value;
            return { set: (next: boolean) => (editorView.keys[key] = next) };
          },
          createDecorationsCollection: () => ({ clear: () => undefined }),
        },
        {
          languages: {
            registerCompletionItemProvider: (_language: string, provider: typeof editorView.provider) => {
              editorView.provider = provider;
              return { dispose: () => editorView.disposed.push('completion-provider') };
            },
            CompletionItemKind: { Function: 1 },
            CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
          },
          editor: {
            defineTheme: () => undefined,
            setTheme: () => undefined,
            setModelMarkers: (changed: { uri: unknown }, _owner: string, markers: unknown[]) => {
              editorView.markers = markers;
              editorView.markerListeners.forEach((listener) => listener([changed.uri]));
            },
            getModelMarkers: () => editorView.markers,
            EditorOption: { wordWrap: 141 },
            onDidChangeMarkers: (listener: (resources: unknown[]) => void) => {
              editorView.markerListeners.push(listener);
              return {
                dispose: () => {
                  editorView.markerListeners = editorView.markerListeners.filter((other) => other !== listener);
                },
              };
            },
          },
          MarkerSeverity: { Warning: 4, Error: 8 },
          KeyMod: { Alt: 512 },
          KeyCode: { F1: 59, KeyZ: 56 },
          Range: class {},
        }
      );
      // MonacoEditor sets itself up once, on the first mount
    }, []);
    return null;
  },
  loader: { config: () => undefined },
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const FUNCTION_ID = 'acme.shared/python/prices';

let root: Root;
let container: HTMLElement;

function renderEditor(
  backend: Backend,
  code: string,
  onCodeValid?: (code: string) => void,
  {
    functionId = FUNCTION_ID,
    language,
    document,
  }: { functionId?: string; language?: 'python' | 'r'; document?: string } = {}
) {
  act(() =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <BackendProvider backend={backend}>
            <MonacoEditor
              code={code}
              functionId={functionId}
              language={language}
              onCodeValid={onCodeValid}
              document={document}
            />
          </BackendProvider>
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
}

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
  vi.useFakeTimers();
  container = document.createElement('div');
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

describe('MonacoEditor', () => {
  it('checks the code through the catalog that the backend provides now', async () => {
    const first = vi.fn(async () => undefined);
    const second = vi.fn(async () => undefined);

    renderEditor(
      fakeBackend({ functionCatalog: { validateSyntax: first } }),
      'a = 1'
    );
    await act(() => vi.advanceTimersByTimeAsync(800));

    expect(first).toHaveBeenCalledWith(FUNCTION_ID, 'a = 1');

    // The checker was made on mount, with the first backend in scope
    renderEditor(
      fakeBackend({ functionCatalog: { validateSyntax: second } }),
      'a = 2'
    );
    await act(() => vi.advanceTimersByTimeAsync(800));

    expect(second).toHaveBeenCalledWith(FUNCTION_ID, 'a = 2');
    expect(first).toHaveBeenCalledTimes(1);
  });

  it('says when the latest code passes its check, with that code, so its inputs can be read', async () => {
    const validateSyntax = vi.fn(async (_functionId: string, code: string) => {
      if (code.includes('(:')) {
        throw {
          error: { message: 'SyntaxError at line 1, column 12: invalid syntax' },
        };
      }
    });
    const onCodeValid = vi.fn();
    const backend = fakeBackend({ functionCatalog: { validateSyntax } });

    renderEditor(backend, 'def handle(x):', onCodeValid);
    await act(() => vi.advanceTimersByTimeAsync(800));
    renderEditor(backend, 'def handle(:', onCodeValid);
    await act(() => vi.advanceTimersByTimeAsync(800));
    // Only the latest of two quick edits is checked
    renderEditor(backend, 'def handle(x, y', onCodeValid);
    renderEditor(backend, 'def handle(x, y):', onCodeValid);
    await act(() => vi.advanceTimersByTimeAsync(800));

    expect(validateSyntax.mock.calls.map(([, code]) => code)).toEqual([
      'def handle(x):',
      'def handle(:',
      'def handle(x, y):',
    ]);
    expect(onCodeValid.mock.calls).toEqual([
      ['def handle(x):'],
      ['def handle(x, y):'],
    ]);
  });

  it('waits for the latest check, and an earlier one ending meanwhile leaves it waiting', async () => {
    // Each check answers once told to
    const answers: (() => void)[] = [];
    const validateSyntax = vi.fn(
      () => new Promise<undefined>((resolve) => answers.push(() => resolve(undefined)))
    );
    const backend = fakeBackend({ functionCatalog: { validateSyntax } });
    const waits: boolean[] = [];
    const render = (code: string) =>
      act(() =>
        root.render(
          <MantineProvider stylesTransform={emotionTransform}>
            <MantineEmotionProvider>
              <BackendProvider backend={backend}>
                <MonacoEditor
                  code={code}
                  functionId={FUNCTION_ID}
                  setIsWaitingToValidate={(waiting) => waits.push(waiting)}
                />
              </BackendProvider>
            </MantineEmotionProvider>
          </MantineProvider>
        )
      );

    render('a = 1');
    await act(() => vi.advanceTimersByTimeAsync(800));
    expect(validateSyntax).toHaveBeenCalledTimes(1);
    // An edit while the first check is going: its check waits its turn
    render('a = 2');
    await act(async () => answers[0]!());
    expect(waits.at(-1)).toBe(true);

    await act(() => vi.advanceTimersByTimeAsync(800));
    expect(validateSyntax).toHaveBeenLastCalledWith(FUNCTION_ID, 'a = 2');
    expect(waits.at(-1)).toBe(true);
    await act(async () => answers[1]!());
    expect(waits.at(-1)).toBe(false);
  });

  it("highlights an R brick as R, checks it in R's runtime, and marks where its first syntax error is", async () => {
    const validateSyntax = vi.fn(async (_functionId: string, code: string) => {
      if (code.includes('{{')) {
        throw {
          error: { message: "SyntaxError at line 2, column 23: unexpected '{'" },
        };
      }
    });
    const backend = fakeBackend({ functionCatalog: { validateSyntax } });

    renderEditor(backend, 'handle <- function() {}', undefined, { functionId: '_root.lib/r/', language: 'r' });
    expect(editorView.language).toBe('r');
    await act(() => vi.advanceTimersByTimeAsync(800));
    expect(validateSyntax).toHaveBeenLastCalledWith('_root.lib/r/', 'handle <- function() {}');
    expect(editorView.markers).toEqual([]);

    renderEditor(backend, '#\' x\nhandle <- function() {{', undefined, { functionId: '_root.lib/r/', language: 'r' });
    await act(() => vi.advanceTimersByTimeAsync(800));
    expect(editorView.markers).toEqual([
      expect.objectContaining({ message: "unexpected '{'", startLineNumber: 2, startColumn: 23, endLineNumber: 2, endColumn: 23 }),
    ]);
  });

  it('marks a syntax error at its character after an emoji, which takes two of the editor\'s columns', async () => {
    const code = 's = "😀😀" +\nt = 1';
    const validateSyntax = vi.fn(async () => {
      // Python counts the column in characters: the line's end
      throw { error: { message: 'SyntaxError at line 1, column 11: invalid syntax' } };
    });
    renderEditor(fakeBackend({ functionCatalog: { validateSyntax } }), code);
    await act(() => vi.advanceTimersByTimeAsync(800));

    expect(editorView.markers).toEqual([
      expect.objectContaining({ startLineNumber: 1, startColumn: 13, endColumn: 13 }),
    ]);
  });

  it("leaves no earlier marker behind when a check fails without a position, as a network error does", async () => {
    let failure: unknown = { error: { message: 'SyntaxError at line 1, column 12: invalid syntax' } };
    const validateSyntax = vi.fn(async () => {
      throw failure;
    });
    const backend = fakeBackend({ functionCatalog: { validateSyntax } });
    renderEditor(backend, 'def handle(:');
    await act(() => vi.advanceTimersByTimeAsync(800));
    expect(editorView.markers).toHaveLength(1);

    failure = new TypeError('Failed to fetch');
    renderEditor(backend, 'def handle(x):');
    await act(() => vi.advanceTimersByTimeAsync(800));
    expect(editorView.markers).toEqual([]);
  });

  it('counts columns past characters outside the Basic Multilingual Plane as two, and keeps others', () => {
    const model = (text: string) => ({ getLineCount: () => text.split('\n').length, getLineContent: (n: number) => text.split('\n')[n - 1]! });
    expect(editorColumn(model('x = "é" +'), 1, 9)).toBe(9);
    expect(editorColumn(model('a\n"🙂" +'), 2, 5)).toBe(6);
    // Past the line's end, and on a line the code doesn't have, as R's end of input
    expect(editorColumn(model('"🙂"'), 1, 6)).toBe(7);
    expect(editorColumn(model('x <- ('), 2, 0)).toBe(0);
  });

  it("shows code that has no brick id, such as the assistant's suggestion, without checking it", async () => {
    const validateSyntax = vi.fn(async () => undefined);
    act(() =>
      root.render(
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <BackendProvider backend={fakeBackend({ functionCatalog: { validateSyntax } })}>
              <MonacoEditor code="handle <- function() 1" language="r" readOnly />
            </BackendProvider>
          </MantineEmotionProvider>
        </MantineProvider>
      )
    );
    await act(() => vi.advanceTimersByTimeAsync(800));

    expect(editorView.language).toBe('r');
    expect(validateSyntax).not.toHaveBeenCalled();
  });

  it('highlights a brick as Python by default', () => {
    renderEditor(fakeBackend({ functionCatalog: { validateSyntax: async () => undefined } }), 'a = 1');
    expect(editorView.language).toBe('python');
  });

  it("shows its loading text and the app's snippet actions in the user's language", async () => {
    addLanguage('de', async () => ({
      catalog: {
        Loading: 'Wird geladen',
        Snippets: 'Codevorlagen',
        'Snippet: {name}': 'Codevorlage: {name}',
      },
    }));
    await chooseLocale({ language: 'de', formats: null, timeZone: null });
    editorView.actions = [];
    editorView.descriptors = [];
    try {
      renderEditor(fakeBackend({ functionCatalog: { validateSyntax: async () => undefined } }), 'a = 1');

      expect(editorView.loading).toBe('Wird geladen');
      expect(editorView.actions[0]).toBe('Codevorlagen');
      // A snippet's name is its widget's type, which stays English
      expect(editorView.actions).toContain('Codevorlage: Bar Chart');

      // The Snippets item filters the command palette by the start of the snippets' labels, as
      // the user's language says them, so it lists them, and not itself
      const palette = document.createElement('div');
      palette.className = 'quick-input-widget';
      palette.innerHTML = '<div class="ibwrapper"><input></div>';
      document.body.append(palette);
      try {
        const opener = editorView.descriptors.find(({ id }) => id === 'open-snippet-palette')!;
        opener.run({ trigger: () => undefined });
        expect(palette.querySelector('input')!.value).toBe('> Codevorlage:');
      } finally {
        palette.remove();
      }
    } finally {
      await chooseLocale(ENGLISH);
    }
  });

  it('offers the snippets, which are Python, only while the code is Python and can change', () => {
    const backend = fakeBackend({ functionCatalog: { validateSyntax: async () => undefined } });
    editorView.descriptors = [];
    editorView.keys = {};
    renderEditor(backend, 'a = 1');

    // The snippets' actions, and not the ones that list the editor's keys and wrap its lines, which
    // are offered on all code
    const snippetActions = editorView.descriptors.filter(({ id }) => id !== 'list-editor-keys' && id !== 'toggle-word-wrap');
    const preconditions = new Set(snippetActions.map(({ precondition }) => precondition));
    expect(preconditions.size).toBe(1);
    const [key] = Object.keys(editorView.keys);
    expect(key).toBeDefined();
    // Monaco's own key for read-only code
    expect([...preconditions]).toEqual([`${key} && !editorReadonly`]);
    expect(editorView.keys[key!]).toBe(true);

    // The new brick's page switches its language to R, and back
    renderEditor(backend, 'handle <- function() 1', undefined, { language: 'r' });
    expect(editorView.keys[key!]).toBe(false);
    renderEditor(backend, 'a = 1', undefined, { language: 'python' });
    expect(editorView.keys[key!]).toBe(true);
  });

  it("lists the editor's keys in a dialog on Alt + F1", async () => {
    editorView.descriptors = [];
    renderEditor(fakeBackend({ functionCatalog: { validateSyntax: async () => undefined } }), 'a = 1');
    const action = editorView.descriptors.find(({ id }) => id === 'list-editor-keys')!;
    expect(action.label).toBe('Code editor keys');
    // Monaco's KeyMod.Alt | KeyCode.F1
    expect(action.keybindings).toEqual([512 | 59]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    act(() => action.run({}));
    await act(() => vi.advanceTimersByTimeAsync(500));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('h2')!.textContent).toBe('Code editor keys');
    const rows = [...dialog.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent));
    expect(rows).toContainEqual(['F8', 'Go to the next problem in the code']);
    expect(rows).toContainEqual(['Alt + F1', 'List these keys']);
    expect(rows).toContainEqual(['Alt + Z', 'Turn word wrap on or off']);
  });

  it('turns word wrap on and off on Alt + Z, starting off, and leaves the code as it is', () => {
    editorView.descriptors = [];
    editorView.setValues = [];
    renderEditor(fakeBackend({ functionCatalog: { validateSyntax: async () => undefined } }), 'a = 1');
    const action = editorView.descriptors.find(({ id }) => id === 'toggle-word-wrap')!;
    expect(action.label).toBe('Turn word wrap on or off');
    // Monaco's KeyMod.Alt | KeyCode.KeyZ
    expect(action.keybindings).toEqual([512 | 56]);

    // The editor whose key was pressed, with Monaco's default, no wrapping
    let wordWrap = 'off';
    const target = {
      getOption: (option: number) => (option === 141 ? wordWrap : undefined),
      updateOptions: (options: { wordWrap: string }) => {
        wordWrap = options.wordWrap;
      },
    };
    action.run(target);
    expect(wordWrap).toBe('on');
    action.run(target);
    expect(wordWrap).toBe('off');
    // Wrapping changes only how the code shows, not the code
    expect(editorView.setValues).toEqual([]);
    expect(editorView.value).toBe('a = 1');
  });

  it('says in a polite status how many problems the code has each time that changes, once its markers settle', async () => {
    const validateSyntax = vi.fn(async (_functionId: string, code: string) => {
      if (code.includes('(:')) throw { error: { message: 'SyntaxError at line 1, column 12: invalid syntax' } };
    });
    const backend = fakeBackend({ functionCatalog: { validateSyntax } });
    const status = () => container.querySelector('[role="status"]')!;

    renderEditor(backend, 'def handle(x):');
    await act(() => vi.advanceTimersByTimeAsync(800 + 1000));
    expect(status().getAttribute('aria-live')).toBe('polite');
    // Code that starts without problems says nothing
    expect(status().textContent).toBe('');

    renderEditor(backend, 'def handle(:');
    await act(() => vi.advanceTimersByTimeAsync(800));
    expect(status().textContent).toBe('');
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(status().textContent).toBe('1 problem in the code, the first on line 1: invalid syntax. Press F8 to go to it.');

    renderEditor(backend, 'def handle(x):');
    await act(() => vi.advanceTimersByTimeAsync(800 + 1000));
    expect(status().textContent).toBe('No problems in the code.');
  });

  it("disposes the actions and the completion provider it added once it unmounts, so Monaco's registry doesn't keep the editor", () => {
    editorView.descriptors = [];
    editorView.disposed = [];
    renderEditor(fakeBackend({ functionCatalog: { validateSyntax: async () => undefined } }), 'a = 1');
    const added = editorView.descriptors.map(({ id }) => id);
    expect(added).toContain('open-snippet-palette');
    expect(editorView.disposed).toEqual([]);

    act(() => root.render(<></>));

    expect(editorView.disposed.sort()).toEqual([...added, 'completion-provider'].sort());
  });

  it("starts the undo history again with another document's code, and not on the same document's changes", () => {
    const backend = fakeBackend({});
    editorView.setValues = [];
    renderEditor(backend, 'a = 1', undefined, { document: 'times2' });
    // Changes to the same document stay undoable
    renderEditor(backend, 'a = 11', undefined, { document: 'times2' });
    expect(editorView.setValues).toEqual([]);

    // Another one's code is where its history starts, as it comes in the same render
    renderEditor(backend, 'b = 2', undefined, { document: 'times3' });
    expect(editorView.setValues).toEqual(['b = 2']);
    renderEditor(backend, 'b = 22', undefined, { document: 'times3' });
    expect(editorView.setValues).toEqual(['b = 2']);
  });

  it("detects the indentation again for another document's code or language, falling back to the language's usual one", () => {
    const backend = fakeBackend({});
    const rBrick = 'handle <- function(n = 5L) {\n  data.frame(x = n)\n}';
    const pythonTemplate = 'def handle(n: int = 5):\n    return n';
    const rTemplate = 'handle <- function(n = 5L) {\n  n\n}';
    editorView.detections = [];
    renderEditor(backend, rBrick, undefined, { language: 'r', document: 'rbrick' });
    expect(editorView.detections).toEqual([{ code: rBrick, insertSpaces: true, tabSize: 2 }]);

    // Edits within the same document keep its indentation
    renderEditor(backend, `${rBrick}\n`, undefined, { language: 'r', document: 'rbrick' });
    expect(editorView.detections).toHaveLength(1);

    // A new brick's Python template, shown in the editor that showed the R brick
    editorView.setValues = [];
    renderEditor(backend, pythonTemplate, undefined, { language: 'python', document: 'new' });
    expect(editorView.setValues).toEqual([pythonTemplate]);
    expect(editorView.detections.slice(1)).toEqual([{ code: pythonTemplate, insertSpaces: true, tabSize: 4 }]);
    renderEditor(backend, `${pythonTemplate}\n`, undefined, { language: 'python', document: 'new' });
    expect(editorView.detections).toHaveLength(2);

    // The new brick switches to R, which swaps its template, as the same document
    renderEditor(backend, rTemplate, undefined, { language: 'r', document: 'new' });
    expect(editorView.detections.slice(2)).toEqual([{ code: rTemplate, insertSpaces: true, tabSize: 2 }]);
    expect(editorView.setValues).toEqual([pythonTemplate]);
  });

  it("writes a snippet as an edit between undo stops, so Undo brings the code back", () => {
    editorView.descriptors = [];
    renderEditor(fakeBackend({ functionCatalog: { validateSyntax: async () => undefined } }), 'a = 1');
    const calls: unknown[][] = [];
    const range = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 6 };
    const editor = new Proxy(
      { getModel: () => ({ getFullModelRange: () => range }) },
      {
        get: (target, name: string) =>
          name in target ? target[name as keyof typeof target] : (...args: unknown[]) => calls.push([name, ...args]),
      }
    );

    editorView.descriptors.find(({ id }) => id === 'line-chart-snippet')!.run(editor);

    expect(calls.map(([name]) => name).slice(0, 3)).toEqual(['pushUndoStop', 'executeEdits', 'pushUndoStop']);
    const [, , edits] = calls[1]!;
    expect(edits).toEqual([expect.objectContaining({ range, text: expect.stringContaining('def handle(') })]);
    expect(calls.map(([name]) => name)).not.toContain('setValue');
  });

  it("suggests handle after def with a description and a body indented by four spaces", () => {
    renderEditor(fakeBackend({ functionCatalog: { validateSyntax: async () => undefined } }), 'a = 1');
    const model = Object.assign(editorView.model as object, {
      getValueInRange: () => 'def ',
      getWordUntilPosition: () => ({ startColumn: 5, endColumn: 5 }),
    });

    const [suggestion] = editorView.provider!.provideCompletionItems(model, { lineNumber: 1, column: 5 }).suggestions;

    expect(suggestion!.documentation).toBe(
      'The function the app runs for the brick. Its type hints say what each input and output holds.'
    );
    expect(suggestion!.insertText).toBe('handle(${1}) -> ${2}:\n    ');
  });

  it("suggests handle only in its own code, and not while the code can't be typed in", () => {
    const backend = fakeBackend({ functionCatalog: { validateSyntax: async () => undefined } });
    renderEditor(backend, 'a = 1');
    const def = {
      getValueInRange: () => 'def ',
      getWordUntilPosition: () => ({ startColumn: 5, endColumn: 5 }),
    };
    const at = { lineNumber: 1, column: 5 };

    // Another editor's code on the page, such as the assistant's suggestion beside the brick's
    expect(editorView.provider!.provideCompletionItems({ ...def }, at).suggestions).toEqual([]);
    const own = Object.assign(editorView.model as object, def);
    expect(editorView.provider!.provideCompletionItems(own, at).suggestions).toHaveLength(1);

    act(() =>
      root.render(
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <BackendProvider backend={backend}>
              <MonacoEditor code="a = 1" functionId={FUNCTION_ID} readOnly />
            </BackendProvider>
          </MantineEmotionProvider>
        </MantineProvider>
      )
    );
    expect(editorView.provider!.provideCompletionItems(own, at).suggestions).toEqual([]);
  });
});

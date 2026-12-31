import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { Box, useComputedColorScheme, useMantineTheme } from '@mantine/core';
import Editor, { type OnMount } from '@monaco-editor/react';
import type { editor as EditorNs } from 'monaco-editor';
import { t } from '@microquant/model/core/i18n/locale';

import { useBackend } from '../../../core/backend/BackendProvider.tsx';

import './MonacoEditor.css';

import { CommonLoadingOverlay } from '@microquant/ui-kit/core/common/common-loaders/CommonLoadingOverlay.tsx';
import { remStringToPxNumber } from '@microquant/ui-kit/core/utils/common-theme-helpers-util.ts';

import { KEYS_HELP_KEY, tabFocusKey } from './tabFocusKey.ts';
import { MonacoLoadFailed } from './MonacoLoadFailed.tsx';
import { addWrapAction, useEditorKeys } from './EditorKeys.tsx';
import { useProblemsStatus } from './ProblemsStatus.tsx';
import { useMonacoLoader } from './useMonacoLoader.ts';
import { registerHandleCompletion } from './MonacoEditor/completion.ts';
import { INDENT_SIZE, type CodeLanguage } from './MonacoEditor/indent.ts';
import { addSnippets, PYTHON_CODE } from './MonacoEditor/snippet-actions.ts';
import { syntaxChecker } from './MonacoEditor/syntax-check.ts';
import { defineThemes, editorTheme } from './MonacoEditor/themes.ts';

export { editorColumn } from './MonacoEditor/editor-column.ts';

interface Props {
  code: string;
  /** Monaco's language for the code: the brick's, Python by default. */
  language?: CodeLanguage;
  /**
   * The brick's id, `<runtime>/<name>`, which the syntax check runs the code under. Code shown
   * without one, such as the assistant's read-only suggestion, isn't checked.
   */
  functionId?: string;
  onCodeChange?: (code: string) => void;
  isLoading?: boolean;
  setCodeHasError?: (hasError: boolean) => void;
  setIsWaitingToValidate?: (isWaiting: boolean) => void;
  /** Called with the code each time the latest code passes ValidateSyntax, such as to describe it. */
  onCodeValid?: (code: string) => void;
  readOnly?: boolean;
  /**
   * What the code is, such as a brick's id: once it changes, the undo history starts again from
   * the code then, so Undo never brings back another document's code. The page that shows several
   * keeps one editor, whose model takes each one's code as an edit, which Undo would revert.
   */
  document?: string;
  /**
   * A preview's look, as in a panel beside the page: its long lines wrap, at the panel's smaller
   * text size, so the code reads without scrolling sideways, with no line highlighted and no folds
   */
  preview?: boolean;
}

export interface MonacoEditorRef {
  setCursorPosition: (line: number, column: number) => void;
}

/**
 * References to help development, ALL ARE VERY HELPFUL SEE ALL 3:
 * https://github.com/suren-atoyan/monaco-react
 * https://codesandbox.io/p/sandbox/onchange-4nf6g?file=%2Fsrc%2FApp.js%3A16%2C7
 * https://microsoft.github.io/monaco-editor/playground.html?source=v0.47.0#example-customizing-the-appearence-tokens-and-colors
 * https://github.com/microsoft/monaco-editor/blob/main/src/basic-languages/python/python.ts
 *
 */
const MonacoEditor = forwardRef<MonacoEditorRef, Props>(
  (
    {
      code,
      language = 'python',
      functionId,
      onCodeChange,
      isLoading = false,
      setCodeHasError,
      setIsWaitingToValidate,
      onCodeValid,
      readOnly = false,
      document,
      preview = false,
    },
    ref
  ) => {
    // global state
    const theme = useMantineTheme();
    const colorScheme = useComputedColorScheme();
    const { functionCatalog } = useBackend();
    const monacoLoad = useMonacoLoader();
    const monacoReady = monacoLoad === 'ready';
    const keys = useEditorKeys();
    const problems = useProblemsStatus();

    // local state
    const validateRef = useRef<(functionId: string, code: string) => void>(undefined);
    const validationTimeoutRef = useRef<NodeJS.Timeout>(undefined);
    const codeRef = useRef(code);
    const cleanupRef = useRef<() => void>(undefined);
    const decoratorationsRef = useRef<EditorNs.IEditorDecorationsCollection>(undefined);
    const setCodeHasErrorRef = useRef(setCodeHasError);
    const setIsWaitingToValidateRef = useRef(setIsWaitingToValidate);
    const onCodeValidRef = useRef(onCodeValid);
    // validate() is made once, on mount, so it reads the port through a ref
    const functionCatalogRef = useRef(functionCatalog);
    const latestRequestRef = useRef('');
    const editorRef = useRef<EditorNs.IStandaloneCodeEditor | null>(null);
    // Whether the code is Python, which the snippets, all in Python, are offered for
    const languageRef = useRef(language);
    const pythonKeyRef = useRef<EditorNs.IContextKey<boolean>>(undefined);
    // Whether the code can't be typed in, which the completion provider, made on mount, reads
    const readOnlyRef = useRef(readOnly);

    const handleOnMount: OnMount = (editor, monaco) => {
      editorRef.current = editor;
      problems.watch(editor, monaco);
      // Code without indentation gets its language's usual one, and not Monaco's 4 for all
      editor.getModel()?.detectIndentation(true, INDENT_SIZE[languageRef.current]);
      if (!cleanupRef.current) {
        const validate = syntaxChecker(editor, monaco, {
          functionCatalog: functionCatalogRef,
          setCodeHasError: setCodeHasErrorRef,
          setIsWaitingToValidate: setIsWaitingToValidateRef,
          onCodeValid: onCodeValidRef,
          latestRequest: latestRequestRef,
          validationTimeout: validationTimeoutRef,
          decorations: decoratorationsRef,
        });
        validateRef.current = (functionId, code) => {
          validate(functionId, code);
        };
        const completionItemProvider = registerHandleCompletion(
          monaco,
          editor,
          readOnlyRef
        );

        defineThemes(monaco, theme.colors.dark[6]);
        // this is required b/c the theme specified on the component is not applied until after onMount
        monaco.editor.setTheme(editorTheme(colorScheme));

        pythonKeyRef.current = editor.createContextKey(
          PYTHON_CODE,
          languageRef.current === 'python'
        );
        // Monaco keeps each action's command in its registry until the action is disposed, and
        // that holds the editor, with the page it was on, after the editor itself is gone
        const snippetActions = addSnippets(editor);
        // Alt + Z wraps long lines, as in VS Code, on code of any language
        const wrapAction = addWrapAction(editor, monaco);

        cleanupRef.current = () => {
          completionItemProvider.dispose();
          snippetActions.forEach((action) => action.dispose());
          wrapAction.dispose();
          clearTimeout(validationTimeoutRef.current);
        };
      }
      // Alt + F1 lists the editor's keys, after the app's own actions in its command list
      keys.add(editor, monaco);
    };

    // ** effects ** //
    useImperativeHandle(ref, () => ({
      setCursorPosition: (line: number, column: number) => {
        if (editorRef.current) {
          editorRef.current.setPosition({ lineNumber: line, column });
          editorRef.current.revealPositionInCenter({
            lineNumber: line,
            column,
          });
          editorRef.current.focus();
        }
      },
    }));

    useEffect(() => {
      codeRef.current = code;
    }, [code]);
    useEffect(() => {
      languageRef.current = language;
      pythonKeyRef.current?.set(language === 'python');
    }, [language]);
    useEffect(() => {
      readOnlyRef.current = readOnly;
    }, [readOnly]);
    useEffect(() => {
      setCodeHasErrorRef.current = setCodeHasError;
    }, [setCodeHasError]);
    useEffect(() => {
      setIsWaitingToValidateRef.current = setIsWaitingToValidate;
    }, [setIsWaitingToValidate]);
    useEffect(() => {
      onCodeValidRef.current = onCodeValid;
    }, [onCodeValid]);
    useEffect(() => {
      functionCatalogRef.current = functionCatalog;
    }, [functionCatalog]);
    useEffect(() => {
      return () => {
        cleanupRef.current?.();
      };
    }, []);
    // Another document starts the undo history again. The editor takes the code first, in its own
    // effect, which runs before this one in the same render, so the history starts at this code.
    // Monaco detects the indentation only when it makes a model, and the editor keeps one model
    // for every document, so another document, or another language, detects it again from the
    // code then: otherwise Enter and Tab would indent a Python brick shown after an R brick by R's
    // 2 spaces. Edits within a document keep the indentation it has.
    const shownDocument = useRef(document);
    const shownLanguage = useRef(language);
    useEffect(() => {
      const otherDocument = shownDocument.current !== document;
      if (!otherDocument && shownLanguage.current === language) return;
      shownDocument.current = document;
      shownLanguage.current = language;
      const model = editorRef.current?.getModel();
      if (!model) return;
      if (otherDocument) model.setValue(code);
      model.detectIndentation(true, INDENT_SIZE[language]);
    }, [document, language, code]);
    useEffect(() => {
      // if the functionId changes, we want to re-validate b/c it would happen on a save and that means the
      // runtime environment may have changed (note, functionId looks like this 'test.shared/examples/test')
      if (functionId !== undefined) validateRef.current?.(functionId, code);
    }, [functionId, code]);

    return (
      <Box
        data-tour="monaco-editor"
        pos="relative"
        h="100%"
        w="100%"
        style={{ overflow: 'hidden' }}
      >
        <CommonLoadingOverlay visible={isLoading || monacoLoad === 'loading'} zIndex={1} />
        {monacoLoad === 'failed' && <MonacoLoadFailed />}
        {keys.dialog}
        {problems.status}

        {monacoReady && (
          <Editor
            language={language}
            value={code}
            onChange={(val) => {
              onCodeChange?.(val || '');
            }}
            theme={editorTheme(colorScheme)}
            loading={t('Loading')}
            options={{
              // In pixels, as Monaco takes it, at the page's text size, so the code and its line
              // numbers grow with the browser's text size as the rest of the page does
              fontSize: remStringToPxNumber(theme.fontSizes[preview ? 'sm' : 'md']),
              wordWrap: preview ? 'on' : 'off',
              // A preview has no cursor to show, nor folds, and its line numbers take less room
              ...(preview && {
                renderLineHighlight: 'none',
                folding: false,
                lineNumbersMinChars: 3,
                cursorStyle: 'line-thin',
              }),
              scrollbar: {
                useShadows: true,
              },
              overviewRulerLanes: 0,
              minimap: {
                enabled: false,
              },
              scrollBeyondLastLine: false,
              readOnly,
              // Tab indents in the editor, so its name says which key lets Tab leave it, and
              // which key lists its other keys
              ariaLabel: `${t('Code editor. Press {key} to make Tab move the focus out of it, and again to make Tab indent.', {
                key: tabFocusKey(),
              })} ${t('Press {key} to list its keys.', { key: KEYS_HELP_KEY })}`,
            }}
            onMount={handleOnMount}
          />
        )}
      </Box>
    );
  }
);

MonacoEditor.displayName = 'MonacoEditor';

export default MonacoEditor;

import type { Monaco } from '@monaco-editor/react';
import type { editor as EditorNs, IDisposable, Position } from 'monaco-editor';
import { t } from '@microquant/model/core/i18n/locale';

/**
 * Registers the completion that offers `handle` once `def` is typed, for the editor's code.
 * Monaco asks each provider for every Python model on the page, so each editor's answers only for
 * its own code, and only while it can be typed in: two editors, such as the brick's and the
 * assistant's suggestion beside it, would otherwise suggest handle twice. `readOnlyRef` is read at
 * each request, so it follows the editor's latest read-only state.
 */
export function registerHandleCompletion(
  monaco: Monaco,
  editor: EditorNs.IStandaloneCodeEditor,
  readOnlyRef: { readonly current: boolean }
): IDisposable {
  return monaco.languages.registerCompletionItemProvider('python', {
    // add auto-complete if "def" is typed and suggest ["handle(<var>) -> <type>:\n  <body>"]
    provideCompletionItems: (model: EditorNs.ITextModel, position: Position) => {
      if (model !== editor.getModel() || readOnlyRef.current) {
        return { suggestions: [] };
      }
      const textUntilPosition = model.getValueInRange({
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: position.lineNumber,
        endColumn: position.column,
      });
      const match = textUntilPosition.match(/def\s+([^:]*:?)$/);
      if (!match) {
        return { suggestions: [] };
      }
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };
      return {
        suggestions: [
          {
            label: 'handle',
            kind: monaco.languages.CompletionItemKind.Function,
            documentation: t('The function the app runs for the brick. Its type hints say what each input and output holds.'),
            insertText: 'handle(${1}) -> ${2}:\n    ',
            insertTextRules:
              monaco.languages.CompletionItemInsertTextRule
                .InsertAsSnippet,
            range: range,
          },
        ],
      };
    },
  });
}

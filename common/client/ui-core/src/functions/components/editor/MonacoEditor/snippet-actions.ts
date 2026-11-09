import type { editor as EditorNs, IDisposable } from 'monaco-editor';
import { t } from '@microquant/model/core/i18n/locale';

import { snippets } from '../snippets/snippets.ts';

// The context key that holds while the editor's code is Python, which the snippets' actions need
export const PYTHON_CODE = 'microquantPythonCode';
// When the snippets are offered: on Python code that can change, as Monaco refuses edits to
// read-only code
const SNIPPETS_OFFERED = `${PYTHON_CODE} && !editorReadonly`;

// The snippets' actions are the app's, so their labels are in the user's language, beside
// Monaco's own items, which stay English. A snippet's name is its widget's type, which the app
// shows in English everywhere. The snippets are Python, so the actions are offered only while the
// code is. A snippet replaces the code as an edit, which Undo takes back: setting the editor's
// value instead would clear its undo history. The Snippets item opens the command palette filtered
// by the start of the snippets' labels, in the user's language, so it lists the snippets and only
// them.
export function addSnippets(editor: EditorNs.IStandaloneCodeEditor): IDisposable[] {
  const palette = editor.addAction({
    id: 'open-snippet-palette',
    label: t('Snippets'),
    contextMenuGroupId: 'navigation',
    precondition: SNIPPETS_OFFERED,
    run: (ed) => {
      ed.trigger('keyboard', 'editor.action.quickCommand', {});

      const input = document.querySelector<HTMLInputElement>(
        '.quick-input-widget .ibwrapper input'
      );

      if (!input) return;

      input.value = `> ${t('Snippet: {name}', { name: '' }).trim()}`;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    },
  });

  const snippetActions = snippets.map(({ id, label, code }) =>
    editor.addAction({
      id,
      label: t('Snippet: {name}', { name: label }),
      precondition: SNIPPETS_OFFERED,
      run: (ed) => {
        const model = ed.getModel();
        if (!model) return;

        ed.pushUndoStop();
        ed.executeEdits('snippet', [
          { range: model.getFullModelRange(), text: code, forceMoveMarkers: true },
        ]);
        ed.pushUndoStop();

        const lineCount = code.split('\n').length;

        ed.setPosition({ lineNumber: lineCount + 1, column: 1 });

        ed.focus();
      },
    })
  );
  return [palette, ...snippetActions];
}

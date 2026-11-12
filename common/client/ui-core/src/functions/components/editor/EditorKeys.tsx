import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { getDefaultZIndex, Modal, Table } from '@mantine/core';
import type { Monaco } from '@monaco-editor/react';
import type { editor as EditorNs, IDisposable } from 'monaco-editor';
import { t } from '@microquant/model/core/i18n/locale';

import { KEYS_HELP_KEY, tabFocusKey, WRAP_KEY } from './tabFocusKey.ts';

/** Each of a code editor's keys that its list names, with what it does, in the user's language. */
export function editorKeys(
  userAgent: string = globalThis.navigator?.userAgent ?? ''
): { key: string; action: string }[] {
  const mac = /Mac|iPhone|iPad/.test(userAgent);
  return [
    {
      key: tabFocusKey(userAgent),
      action: t('Makes Tab move the focus out of the code editor, rather than indent, until you press it again.'),
    },
    { key: 'F8', action: t('Go to the next problem in the code') },
    { key: 'Shift + F8', action: t('Go to the previous problem in the code') },
    { key: mac ? '⌘ + F' : 'Ctrl + F', action: t('Find in the code') },
    { key: 'Ctrl + Space', action: t('Show suggestions') },
    { key: 'Ctrl + G', action: t('Go to a line') },
    { key: WRAP_KEY, action: t('Turn word wrap on or off') },
    { key: 'F1', action: t("List all the editor's commands") },
    { key: 'Escape', action: t("Close the suggestions, the find bar or a problem's details") },
    { key: KEYS_HELP_KEY, action: t('List these keys') },
  ];
}

/**
 * A code editor's list of its keys, which `Alt + F1` opens, as it opens a code editor's
 * accessibility help elsewhere: `dialog`, to render beside the editor, and `add`, to call with the
 * editor once it mounts. Monaco's own build has no accessibility help, so the key would do nothing,
 * and nothing else names the keys that reach the code's problems, such as F8. Closing the dialog
 * gives the focus back to the editor.
 */
export function useEditorKeys(): {
  dialog: ReactNode;
  add: (editor: EditorNs.IStandaloneCodeEditor, monaco: Monaco) => void;
} {
  const [opened, setOpened] = useState(false);
  const action = useRef<IDisposable>(undefined);

  const add = useCallback((editor: EditorNs.IStandaloneCodeEditor, monaco: Monaco) => {
    action.current?.dispose();
    action.current = addKeysAction(editor, monaco, () => setOpened(true));
  }, []);

  useEffect(
    () => () => {
      action.current?.dispose();
      action.current = undefined;
    },
    []
  );

  return {
    dialog: (
      <Modal
        opened={opened}
        onClose={() => setOpened(false)}
        title={t('Code editor keys')}
        closeButtonProps={{ 'aria-label': t('Close') }}
        // Above the dialog that the editor may be in, such as a widget's editor, which is at the
        // dialogs' level too and would otherwise cover it
        zIndex={getDefaultZIndex('popover')}
        size="lg"
      >
        {opened && <EditorKeysTable />}
      </Modal>
    ),
    add,
  };
}

/**
 * Adds the action that lists the editor's keys, on `Alt + F1`, which also shows in the editor's
 * command list, F1. Monaco keeps the action until it's disposed.
 */
export function addKeysAction(
  editor: Pick<EditorNs.IStandaloneCodeEditor, 'addAction'>,
  monaco: Pick<Monaco, 'KeyMod' | 'KeyCode'>,
  open: () => void
): IDisposable {
  return editor.addAction({
    id: 'list-editor-keys',
    label: t('Code editor keys'),
    keybindings: [monaco.KeyMod.Alt | monaco.KeyCode.F1],
    run: open,
  });
}

/**
 * Adds the action that turns word wrap on or off, on `Alt + Z` as in VS Code, which also shows in
 * the editor's command list, F1. Long lines then wrap at the editor's width, so they read without
 * scrolling sideways, and the code keeps its own line breaks: wrapping only changes how it shows.
 * It starts off, as VS Code's does. Monaco keeps the action until it's disposed.
 */
export function addWrapAction(
  editor: Pick<EditorNs.IStandaloneCodeEditor, 'addAction'>,
  monaco: Pick<Monaco, 'KeyMod' | 'KeyCode'> & { editor: Pick<Monaco['editor'], 'EditorOption'> }
): IDisposable {
  return editor.addAction({
    id: 'toggle-word-wrap',
    label: t('Turn word wrap on or off'),
    keybindings: [monaco.KeyMod.Alt | monaco.KeyCode.KeyZ],
    run: (target) => {
      const wrapped = target.getOption(monaco.editor.EditorOption.wordWrap) !== 'off';
      target.updateOptions({ wordWrap: wrapped ? 'off' : 'on' });
    },
  });
}

function EditorKeysTable() {
  return (
    <Table>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>{t('Shortcut')}</Table.Th>
          <Table.Th>{t('Action')}</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {editorKeys().map(({ key, action }) => (
          <Table.Tr key={key}>
            <Table.Td style={{ whiteSpace: 'nowrap' }}>{key}</Table.Td>
            <Table.Td>{action}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

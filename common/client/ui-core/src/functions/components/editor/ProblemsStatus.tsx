import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { VisuallyHidden } from '@mantine/core';
import type { Monaco } from '@monaco-editor/react';
import type { editor as EditorNs, IDisposable } from 'monaco-editor';

import { watchProblems } from './problems.ts';

/**
 * A code editor's problems status: a polite live region, to render beside the editor, that says
 * how many problems its code has each time that changes, and `watch`, to call with the editor once
 * it mounts. The region is on the page before anything is said in it, as screen readers announce
 * only a change to a live region they already know.
 */
export function useProblemsStatus(): {
  status: ReactNode;
  watch: (editor: EditorNs.IStandaloneCodeEditor, monaco: Monaco) => void;
} {
  const [message, setMessage] = useState('');
  const watching = useRef<IDisposable>(undefined);

  const watch = useCallback((editor: EditorNs.IStandaloneCodeEditor, monaco: Monaco) => {
    watching.current?.dispose();
    watching.current = watchProblems(editor, monaco, setMessage);
  }, []);

  useEffect(
    () => () => {
      watching.current?.dispose();
      watching.current = undefined;
    },
    []
  );

  return {
    status: (
      <VisuallyHidden role="status" aria-live="polite">
        {message}
      </VisuallyHidden>
    ),
    watch,
  };
}

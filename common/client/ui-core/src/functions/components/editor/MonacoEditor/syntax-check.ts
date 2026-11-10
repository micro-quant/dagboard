import type { Monaco } from '@monaco-editor/react';
import type { editor as EditorNs } from 'monaco-editor';
import type { FunctionCatalog } from '@microquant/api-core';
import { v4 as uuid } from 'uuid';

import { editorColumn } from './editor-column.ts';

/**
 * What the syntax check reads and keeps between runs. Each is a ref, read when the check runs, so
 * a check made once, on mount, sees the editor's latest callbacks and backend.
 */
export interface SyntaxCheckRefs {
  functionCatalog: { readonly current: Pick<FunctionCatalog, 'validateSyntax'> };
  setCodeHasError: { readonly current: ((hasError: boolean) => void) | undefined };
  setIsWaitingToValidate: { readonly current: ((isWaiting: boolean) => void) | undefined };
  onCodeValid: { readonly current: ((code: string) => void) | undefined };
  /** The latest check's id: an answer to an earlier one is dropped. */
  latestRequest: { current: string };
  /** The pending check's timer, which a newer check and the editor's cleanup clear. */
  validationTimeout: { current: NodeJS.Timeout | undefined };
  /** The line decoration of the latest syntax error. */
  decorations: { current: EditorNs.IEditorDecorationsCollection | undefined };
}

/**
 * The editor's syntax check: each call clears the last error, then, once no other call comes for
 * 800 ms, asks the backend to check the code under the brick's id. A `SyntaxError at line L,
 * column C: message` answer becomes a warning marker and a line decoration at that place.
 */
export function syntaxChecker(
  editor: EditorNs.IStandaloneCodeEditor,
  monaco: Monaco,
  refs: SyntaxCheckRefs
): (functionId: string, code: string) => void {
  const {
    functionCatalog: functionCatalogRef,
    setCodeHasError: setCodeHasErrorRef,
    setIsWaitingToValidate: setIsWaitingToValidateRef,
    onCodeValid: onCodeValidRef,
    latestRequest: latestRequestRef,
    validationTimeout: validationTimeoutRef,
    decorations: decoratorationsRef,
  } = refs;
  const regex = /^SyntaxError at line (\d+), column (\d+): (.*)$/;
  const validate = (functionId: string, code: string) => {
    const latestRequestId = uuid();
    latestRequestRef.current = latestRequestId;
    setIsWaitingToValidateRef.current?.(true);
    decoratorationsRef.current?.clear(); // ref: A.clear
    setCodeHasErrorRef.current?.(false);
    clearTimeout(validationTimeoutRef.current);
    validationTimeoutRef.current = setTimeout(() => {
      functionCatalogRef.current
        .validateSyntax(functionId, code)
        .then(() => {
          if (latestRequestRef.current != latestRequestId) {
            return;
          }
          decoratorationsRef.current?.clear(); // fixes edge-case where A.set occurs after A.clear occurs
          setCodeHasErrorRef.current?.(false);
          monaco.editor.setModelMarkers(editor.getModel()!, 'owner', []);
          onCodeValidRef.current?.(code);
        })
        .catch((reason) => {
          if (latestRequestRef.current != latestRequestId) {
            return;
          }
          setCodeHasErrorRef.current?.(true);
          // A failure without a position, such as a network error, which may not be a
          // status, leaves no marker of an earlier check behind
          const message: unknown = reason?.error?.message;
          const matches =
            typeof message === 'string' ? regex.exec(message) : null;
          if (!matches) {
            monaco.editor.setModelMarkers(editor.getModel()!, 'owner', []);
          }
          if (matches && matches.length >= 3) {
            const line = parseInt(matches[1]!);
            const col = editorColumn(
              editor.getModel()!,
              line,
              parseInt(matches[2]!)
            );
            const errMsg = matches[3]!;
            const markers: EditorNs.IMarkerData[] = [];
            markers.push({
              message: errMsg,
              severity: monaco.MarkerSeverity.Warning,
              startLineNumber: line,
              startColumn: col,
              endLineNumber: line,
              endColumn: col,
            });
            monaco.editor.setModelMarkers(
              editor.getModel()!,
              'owner',
              markers
            );
            decoratorationsRef.current =
              editor.createDecorationsCollection([
                {
                  range: new monaco.Range(line, col, line, col),
                  options: {
                    linesDecorationsClassName: 'warning-decoration',
                    linesDecorationsTooltip: errMsg,
                    isWholeLine: true,
                  },
                },
              ]);
          }
        })
        .finally(() => {
          // An earlier check ending leaves the latest one's wait, which its own end ends
          if (latestRequestRef.current == latestRequestId) {
            setIsWaitingToValidateRef.current?.(false);
          }
        });
    }, 800);
  };
  return validate;
}

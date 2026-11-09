import type { Monaco } from '@monaco-editor/react';
import type { editor as EditorNs, IDisposable } from 'monaco-editor';
import { t } from '@microquant/model/core/i18n/locale';

/**
 * How long the editor's markers stay unchanged before the status says how many there are. The
 * syntax check and the CSS worker each replace their markers as the code changes, so a count read
 * while they still change would announce problems that last a moment.
 */
export const PROBLEMS_SETTLE_MS = 1000;

/** What the status says of a code's problems: how many, and the first one, with the key that goes to it. */
export function problemsMessage(
  problems: readonly Pick<EditorNs.IMarker, 'startLineNumber' | 'message'>[]
): string {
  const first = problems[0];
  if (!first) return t('No problems in the code.');
  return t(
    '{count, plural, one {# problem in the code} other {# problems in the code}}, the first on line {line}: {message}. Press F8 to go to it.',
    { count: problems.length, line: first.startLineNumber, message: first.message }
  );
}

/**
 * Calls `announce` each time the number of problems in the editor's code changes, once its
 * markers have settled: the errors and warnings that the editor marks with a squiggle, whichever
 * check set them. A screen reader hears of a problem only from such a status, since the squiggle
 * and the gutter's mark are drawn and Monaco itself says nothing until the user goes to one.
 * Nothing is said while the count stays the same, and the code's first count is said only when it
 * has problems.
 */
export function watchProblems(
  editor: Pick<EditorNs.IStandaloneCodeEditor, 'getModel'>,
  monaco: Pick<Monaco, 'editor' | 'MarkerSeverity'>,
  announce: (message: string) => void
): IDisposable {
  let announced = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const report = () => {
    const model = editor.getModel();
    if (!model) return;
    const problems = monaco.editor
      .getModelMarkers({ resource: model.uri })
      .filter((marker) => marker.severity >= monaco.MarkerSeverity.Warning)
      .sort((a, b) => a.startLineNumber - b.startLineNumber || a.startColumn - b.startColumn);
    if (problems.length === announced) return;
    announced = problems.length;
    announce(problemsMessage(problems));
  };
  const markers = monaco.editor.onDidChangeMarkers((resources) => {
    const uri = editor.getModel()?.uri.toString();
    if (!resources.some((resource) => resource.toString() === uri)) return;
    clearTimeout(timer);
    timer = setTimeout(report, PROBLEMS_SETTLE_MS);
  });
  return {
    dispose: () => {
      clearTimeout(timer);
      markers.dispose();
    },
  };
}

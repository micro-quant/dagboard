// A code editor's problems status: what it says of the code's problems, and when it says it.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Monaco } from '@monaco-editor/react';
import type { editor as EditorNs } from 'monaco-editor';

import { PROBLEMS_SETTLE_MS, problemsMessage, watchProblems } from './problems.ts';

const WARNING = 4;
const ERROR = 8;
const INFO = 2;

type Marker = Pick<EditorNs.IMarker, 'severity' | 'startLineNumber' | 'startColumn' | 'message'> & { resource: string };

// A stand-in for Monaco's markers: each model's markers, set as a check sets them, and what
// listens for their change
function fakeMonaco() {
  let markers: Marker[] = [];
  const listeners = new Set<(resources: { toString(): string }[]) => void>();
  const monaco = {
    MarkerSeverity: { Hint: 1, Info: INFO, Warning: WARNING, Error: ERROR },
    editor: {
      getModelMarkers: ({ resource }: { resource: { toString(): string } }) =>
        markers.filter((marker) => marker.resource === resource.toString()),
      onDidChangeMarkers: (listener: (resources: { toString(): string }[]) => void) => {
        listeners.add(listener);
        return { dispose: () => listeners.delete(listener) };
      },
    },
  };
  const set = (resource: string, next: Omit<Marker, 'resource'>[]) => {
    markers = [...markers.filter((marker) => marker.resource !== resource), ...next.map((marker) => ({ ...marker, resource }))];
    listeners.forEach((listener) => listener([{ toString: () => resource }]));
  };
  return { monaco: monaco as unknown as Pick<Monaco, 'editor' | 'MarkerSeverity'>, set, listeners };
}

const MODEL = 'inmemory://model/1';
const editor = { getModel: () => ({ uri: { toString: () => MODEL } }) } as unknown as Pick<EditorNs.IStandaloneCodeEditor, 'getModel'>;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test('says how many problems there are, and where the first one is and what it says', () => {
  expect(problemsMessage([])).toBe('No problems in the code.');
  expect(problemsMessage([{ startLineNumber: 3, message: 'invalid syntax' }])).toBe(
    '1 problem in the code, the first on line 3: invalid syntax. Press F8 to go to it.'
  );
  expect(
    problemsMessage([
      { startLineNumber: 2, message: 'colon expected' },
      { startLineNumber: 5, message: 'unknown property' },
    ])
  ).toBe('2 problems in the code, the first on line 2: colon expected. Press F8 to go to it.');
});

test("announces the count of the editor's errors and warnings once its markers settle, and only when it changes", () => {
  const { monaco, set } = fakeMonaco();
  const announce = vi.fn();
  watchProblems(editor, monaco, announce);

  // The code's first check finds nothing: nothing to say
  set(MODEL, []);
  vi.advanceTimersByTime(PROBLEMS_SETTLE_MS);
  expect(announce).not.toHaveBeenCalled();

  // Markers that change again before they settle are counted once
  set(MODEL, [{ severity: ERROR, startLineNumber: 4, startColumn: 1, message: 'colon expected' }]);
  vi.advanceTimersByTime(PROBLEMS_SETTLE_MS - 1);
  set(MODEL, [
    { severity: WARNING, startLineNumber: 4, startColumn: 9, message: 'unknown property' },
    { severity: ERROR, startLineNumber: 2, startColumn: 5, message: 'colon expected' },
    // Information, such as a hint, isn't counted as a problem
    { severity: INFO, startLineNumber: 1, startColumn: 1, message: 'a hint' },
  ]);
  expect(announce).not.toHaveBeenCalled();
  vi.advanceTimersByTime(PROBLEMS_SETTLE_MS);
  expect(announce.mock.calls).toEqual([['2 problems in the code, the first on line 2: colon expected. Press F8 to go to it.']]);

  // The same count says nothing again
  set(MODEL, [
    { severity: WARNING, startLineNumber: 6, startColumn: 1, message: 'unknown property' },
    { severity: ERROR, startLineNumber: 7, startColumn: 1, message: 'colon expected' },
  ]);
  vi.advanceTimersByTime(PROBLEMS_SETTLE_MS);
  expect(announce).toHaveBeenCalledTimes(1);

  set(MODEL, []);
  vi.advanceTimersByTime(PROBLEMS_SETTLE_MS);
  expect(announce.mock.calls.at(-1)).toEqual(['No problems in the code.']);
});

test("ignores another model's markers, and stops once disposed", () => {
  const { monaco, set, listeners } = fakeMonaco();
  const announce = vi.fn();
  const watching = watchProblems(editor, monaco, announce);

  set('inmemory://model/2', [{ severity: ERROR, startLineNumber: 1, startColumn: 1, message: 'elsewhere' }]);
  vi.advanceTimersByTime(PROBLEMS_SETTLE_MS);
  expect(announce).not.toHaveBeenCalled();

  set(MODEL, [{ severity: ERROR, startLineNumber: 1, startColumn: 1, message: 'invalid syntax' }]);
  watching.dispose();
  vi.advanceTimersByTime(PROBLEMS_SETTLE_MS);
  expect(announce).not.toHaveBeenCalled();
  expect(listeners.size).toBe(0);
});

// The code editor's list of its keys names each with its macOS form on a Mac.
import { expect, test } from 'vitest';

import { editorKeys } from './EditorKeys.tsx';

const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';

test('names the keys that reach the code\'s problems, find, suggestions, word wrap and the command list', () => {
  expect(editorKeys(WINDOWS).map(({ key }) => key)).toEqual([
    'Ctrl + M',
    'F8',
    'Shift + F8',
    'Ctrl + F',
    'Ctrl + Space',
    'Ctrl + G',
    'Alt + Z',
    'F1',
    'Escape',
    'Alt + F1',
  ]);
});

test("names a Mac's keys on a Mac, where ⌘ + M minimizes and ⌘ finds", () => {
  const keys = editorKeys(MAC).map(({ key }) => key);
  expect(keys).toContain('Ctrl + Shift + M');
  expect(keys).toContain('⌘ + F');
  expect(keys).not.toContain('Ctrl + F');
});

import type { Monaco } from '@monaco-editor/react';

/** The editor's theme for a colour scheme: one of the two that `defineThemes` makes. */
export function editorTheme(colorScheme: 'light' | 'dark'): string {
  return colorScheme === 'dark' ? 'mq-dark' : 'mq-light';
}

/** Defines the editor's dark theme, on the app's dark background, and its light one. */
export function defineThemes(monaco: Monaco, darkBackground: string): void {
  monaco.editor.defineTheme('mq-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': darkBackground,
    },
  });
  monaco.editor.defineTheme('mq-light', {
    base: 'vs',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#ffffff',
    },
  });
}

import type { ReactNode } from 'react';
import { t } from '@microquant/model/core/i18n/locale';
import { Box, useComputedColorScheme, useMantineTheme } from '@mantine/core';
import { Editor, type BeforeMount, type OnMount } from '@monaco-editor/react';

import { remStringToPxNumber } from '../utils/common-theme-helpers-util.ts';

export const CustomMonacoInput = ({
  language,
  label,
  value,
  onChange,
  ariaLabel,
  onMount,
}: {
  language: string;
  label: string | ReactNode;
  value: string;
  onChange: (value: string | undefined) => void;
  /**
   * The name a screen reader says as the editor takes the focus. Tab indents in it, so the name
   * should say which key lets Tab leave it: Monaco's own is just "Editor content".
   */
  ariaLabel?: string;
  /** Called with the editor and Monaco once the editor has mounted. */
  onMount?: OnMount;
}) => {
  // ** global state ** //
  const theme = useMantineTheme();
  const colorScheme = useComputedColorScheme();

  // The brick editor's themes, defined before the editor mounts, so that its theme, which follows
  // the color scheme, is there from the first paint and on each switch
  const beforeMount: BeforeMount = (monaco) => {
    monaco.editor.defineTheme('mq-dark', {
      base: 'vs-dark',
      inherit: true,
      rules: [],
      colors: {
        'editor.background': theme.colors.dark[6],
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
  };

  return (
    <>
      <Box
        style={{
          // As every input's label, which passes AA in both schemes
          color: 'var(--mantine-color-dimmed)',
          fontSize: '0.875rem',
        }}
      >
        {label}
      </Box>
      <Editor
        height="300px"
        language={language}
        value={value}
        onChange={onChange}
        beforeMount={beforeMount}
        onMount={onMount}
        theme={colorScheme === 'dark' ? 'mq-dark' : 'mq-light'}
        loading={t('Loading')}
        // In pixels, as Monaco takes it, from the page's text size, so that it grows with the
        // browser's text size as the label does
        options={{ ariaLabel, fontSize: remStringToPxNumber(theme.fontSizes.sm) }}
      />
    </>
  );
};

import type { ComponentProps } from 'react';
import { Box } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import { CommonLoadingOverlay } from '@microquant/ui-kit/core/common/common-loaders/CommonLoadingOverlay.tsx';
import { CustomMonacoInput } from '@microquant/ui-kit/core/custom/CustomMonacoInput.tsx';

import { MonacoLoadFailed } from '../../../functions/components/editor/MonacoLoadFailed.tsx';
import { useEditorKeys } from '../../../functions/components/editor/EditorKeys.tsx';
import { useProblemsStatus } from '../../../functions/components/editor/ProblemsStatus.tsx';
import { KEYS_HELP_KEY, tabFocusKey } from '../../../functions/components/editor/tabFocusKey.ts';
import { useMonacoLoader } from '../../../functions/components/editor/useMonacoLoader.ts';

/**
 * The node's CSS editor: ui-kit's Monaco input, once Monaco's loader is configured. Tab indents in
 * it, and its dialog ignores Escape, so its name says which key lets Tab leave it, as the brick
 * page's code editor does, its status says when the CSS's problems change, and Alt + F1 lists its
 * keys.
 */
export function CssEditor(props: ComponentProps<typeof CustomMonacoInput>) {
  const monacoLoad = useMonacoLoader();
  const problems = useProblemsStatus();
  const keys = useEditorKeys();

  return monacoLoad === 'ready' ? (
    <>
      <CustomMonacoInput
        ariaLabel={`${t('CSS editor. Press {key} to make Tab move the focus out of it, and again to make Tab indent.', {
          key: tabFocusKey(),
        })} ${t('Press {key} to list its keys.', { key: KEYS_HELP_KEY })}`}
        onMount={(editor, monaco) => {
          problems.watch(editor, monaco);
          keys.add(editor, monaco);
        }}
        {...props}
      />
      {problems.status}
      {keys.dialog}
    </>
  ) : (
    <Box pos="relative" h={300}>
      {monacoLoad === 'failed' ? <MonacoLoadFailed /> : <CommonLoadingOverlay visible />}
    </Box>
  );
}

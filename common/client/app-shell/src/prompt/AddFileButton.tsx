import { ActionIcon, Anchor, FileButton, Text, Tooltip } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { notifyInfo } from '@microquant/ui-kit/core/utils/notification-utils.tsx';
import { useRef } from 'react';
import { openLinkAiDialog } from '../link-ai.tsx';

/**
 * Says why the + adds no file with no AI set up: the files are context for the AI alone, which
 * reads them to build the dagboard, with Set up AI in the toast.
 */
export function notifyFilesNeedAi() {
  notifyInfo(
    t('Set up AI to add files'),
    <Text size="sm">
      {t('The files you add here are context for the AI only, so adding one needs AI set up first.')}{' '}
      <Anchor component="button" type="button" size="sm" onClick={() => openLinkAiDialog()}>
        {t('Set up AI')}
      </Anchor>
    </Text>,
  );
}

/**
 * The bare + that adds files, picked again from an empty pick each time. With no AI set up
 * (`aiSetUp` false), it opens no picker, and a toast says why instead.
 */
export function AddFileButton({ onAdd, aiSetUp = true }: { onAdd: (picked: File[]) => void; aiSetUp?: boolean }) {
  const resetPick = useRef<() => void>(null);
  return (
    <FileButton
      multiple
      resetRef={resetPick}
      onChange={(picked) => {
        onAdd(picked);
        resetPick.current?.();
      }}
    >
      {(props) => (
        <Tooltip label={t('Add a notebook, code, a workbook, a CSV file or the data the code reads')}>
          <ActionIcon
            {...props}
            onClick={aiSetUp ? props.onClick : notifyFilesNeedAi}
            variant="transparent"
            color="gray"
            size={40}
            aria-label={t('Add a file')}
          >
            <CustomIconWrapper icon="tabler:plus" size="md" />
          </ActionIcon>
        </Tooltip>
      )}
    </FileButton>
  );
}

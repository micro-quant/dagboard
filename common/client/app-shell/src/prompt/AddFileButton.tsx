import { ActionIcon, FileButton, Tooltip } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { useRef } from 'react';

/** The bare + that adds files, picked again from an empty pick each time. */
export function AddFileButton({ onAdd }: { onAdd: (picked: File[]) => void }) {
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
          <ActionIcon {...props} variant="transparent" color="gray" size={40} aria-label={t('Add a file')}>
            <CustomIconWrapper icon="tabler:plus" size="md" />
          </ActionIcon>
        </Tooltip>
      )}
    </FileButton>
  );
}

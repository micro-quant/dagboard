import { t } from '@microquant/model/core/i18n/locale';
import { useState } from 'react';
import { ActionIcon, Popover, rem } from '@mantine/core';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import useLayoutStore from '../../../../core/hooks/useLayoutStore.ts';
import { BESIDE_THE_PAGE } from '../../../../core/tips/anchors.ts';
import { DBMDListProcessingControls } from './DBMDListProcessingControls.tsx';
import { useDBMDListProcessingStore } from './hooks/useDBMDListProcessingStore.ts';

const DataListProcessing = () => {
  // ** global state ** //
  const [{ searchTerm }, update] = useDBMDListProcessingStore();
  const dataListProcessingType = useLayoutStore(
    (state) => state.dataListProcessingType
  );

  // ** local state ** //
  const [isOpen, setOpened] = useState(false);

  // ** local vars ** //

  return dataListProcessingType === null ? null : (
    <Popover
      opened={isOpen || !!searchTerm.length}
      onChange={setOpened}
      trapFocus={isOpen}
      zIndex={200}
    >
      <Popover.Target>
        <ActionIcon
          variant={isOpen || searchTerm ? 'default' : 'subtle'}
          aria-label={t('Open data processing controls')}
          radius="md"
          size={rem(40)}
          onClick={() => {
            if (!isOpen && !searchTerm.length) {
              setOpened(true);
            } else {
              setOpened(false);
              update({ searchTerm: '' });
            }
          }}
        >
          <CustomIconWrapper icon="tabler:filter" />
        </ActionIcon>
      </Popover.Target>

      {/* The page's own search, which the letters typed on the page go on into. No wider than a
          phone's screen, less a margin each side, so that its controls wrap there */}
      <Popover.Dropdown maw="calc(100vw - 16px)" {...{ [BESIDE_THE_PAGE]: true }}>
        {dataListProcessingType === 'dashboards' && (
          <DBMDListProcessingControls />
        )}
      </Popover.Dropdown>
    </Popover>
  );
};
export default DataListProcessing;

import { t } from '@microquant/model/core/i18n/locale';
import { ActionIcon } from '@mantine/core';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

/** The button over the bottom of the conversation that scrolls down to its latest message. */
export const ScrollToBottom = ({ onClick }: { onClick: () => void }) => (
  <ActionIcon
    size="xl"
    style={{
      position: 'absolute',
      left: '50%',
      transform: 'translateX(-50%)',
      bottom: '0',
      zIndex: 400,
    }}
    onClick={onClick}
    aria-label={t('Scroll to bottom')}
  >
    <CustomIconWrapper icon="tabler:arrow-down" size="xl" />
  </ActionIcon>
);

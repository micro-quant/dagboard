import { t } from '@microquant/model/core/i18n/locale';
import { ActionIcon } from '@mantine/core';

import CustomIcon from '../CustomIcon.tsx';

/** The input's plus button, shown while another colour may be added. */
export const ColorInputRightSection = ({
  handleAddNewColor,
  canAddNewColor,
}: {
  handleAddNewColor: () => void;
  canAddNewColor: boolean;
}) => {
  return canAddNewColor ? (
    <ActionIcon
      onClick={handleAddNewColor}
      aria-label={t('Add new color')}
      data-add-color
    >
      <CustomIcon icon="tabler:plus" size="sm" />
    </ActionIcon>
  ) : null;
};

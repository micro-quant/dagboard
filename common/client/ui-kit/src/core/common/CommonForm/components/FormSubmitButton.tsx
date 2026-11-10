import { t } from '@microquant/model/core/i18n/locale';
import { Loader } from '@mantine/core';

import CustomButton from '../../../custom/CustomButton.tsx';
import CustomIconWrapper from '../../../custom/CustomIcon.tsx';
import type { FormSubmitButtonProps } from '../CommonForm.types.ts';

export const FormSubmitButton = ({
  isLoading = false,
  isSubmitButtonDisabled = false,
  submitButtonOptions,
  dataTour = 'common-form',
  showSubmitButton,
}: FormSubmitButtonProps) => {
  // ** global state ** //

  // ** local state ** //

  // ** local vars ** //

  // ** handlers ** //
  return showSubmitButton ? (
    <CustomButton
      data-tour={dataTour}
      type="submit"
      leftIcon={
        isLoading ? (
          <Loader color="white" size="xs" miw={24} />
        ) : (
          <CustomIconWrapper
            icon={submitButtonOptions?.icon || 'tabler-device-floppy'}
            style={{ pointerEvents: 'none' }}
          />
        )
      }
      color={submitButtonOptions?.color || undefined}
      // Busy, and still enabled so it keeps the focus: the form takes no submit meanwhile
      aria-busy={isLoading || undefined}
      disabled={isSubmitButtonDisabled}
    >
      {submitButtonOptions?.label || t('Save')}
    </CustomButton>
  ) : null;
};

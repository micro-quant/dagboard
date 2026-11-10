import { FocusTrap, Stack } from '@mantine/core';
import type { FormVariable } from '@microquant/ui-kit/core/common/CommonForm/CommonForm.types.ts';
import type { CommonFormProps } from '@microquant/ui-kit/core/common/CommonForm/CommonForm.types.ts';
import { FormAlertMessage } from '@microquant/ui-kit/core/common/CommonForm/components/FormAlertMessage.tsx';
import { FormSubmitSection } from '@microquant/ui-kit/core/common/CommonForm/components/FormSubmitSection.tsx';
import { useCommonFormState } from '@microquant/ui-kit/core/common/CommonForm/hooks/useCommonFormState.ts';

import { FormSections } from './components/FormSections.tsx';

export function CommonForm<F extends readonly FormVariable[]>({
  fields,
  values,
  isDirty = false,
  isLoading,
  message,
  onDataChange,
  onSubmit,
  onCancel,
  submitButtonOptions,
  renderSubmitButton,
  canSaveWhileClean,
  sectionsDefaultClosed = false,
  'data-tour': dataTour,
  withTypeHints,
}: CommonFormProps<F>) {
  const {
    errorsMap,
    fieldsBySection,
    openedSections,
    isValid,
    isSubmitButtonDisabled,
    handleFieldChange,
    handleFieldBlur,
    handleOpenedSectionsChange,
    validateAll,
  } = useCommonFormState({
    fields,
    values,
    onDataChange,
    isDirty,
    canSaveWhileClean: !!canSaveWhileClean,
    sectionsDefaultClosed,
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        // While Save shows it's busy, as while the form saves or reads what its checks compare
        // against, nothing submits it again: Save keeps the focus rather than turn disabled, so
        // a press of it and Enter in a field both come here
        if (isLoading) return;
        // Enter submits without leaving the field, so no field has been checked yet
        if (!validateAll()) return;
        onSubmit?.(values);
      }}
      data-tour={dataTour}
    >
      <FocusTrap>
        <Stack>
          {message && message.location == 'top' && (
            <FormAlertMessage message={message} />
          )}

          <FormSections
            fieldsBySection={fieldsBySection}
            allFields={fields}
            openedSections={openedSections}
            onSectionChange={handleOpenedSectionsChange}
            values={values}
            errorsMap={errorsMap}
            onFieldChange={handleFieldChange}
            onFieldBlur={handleFieldBlur}
            withTypeHints={withTypeHints}
            sectionsDefaultClosed={sectionsDefaultClosed}
          />

          {message && message.location != 'top' && (
            <FormAlertMessage message={message} />
          )}

          <FormSubmitSection
            isValid={isValid}
            isDirty={isDirty}
            onCancel={onCancel}
            renderSubmitButton={renderSubmitButton}
            submitButtonProps={{
              isLoading,
              showSubmitButton: !!onSubmit,
              isSubmitButtonDisabled,
              submitButtonOptions,
              dataTour: dataTour + '-submit-button',
            }}
          />
        </Stack>
      </FocusTrap>
    </form>
  );
}

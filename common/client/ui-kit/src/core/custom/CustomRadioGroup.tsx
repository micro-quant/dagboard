// A radio group that takes its name from aria-label or aria-labelledby, as other elements do.
// Mantine's Radio.Group names its radiogroup element only from its label: an aria-label or an
// aria-labelledby given to it goes to the wrapper around the group, which has no role, so it
// names nothing. Here aria-labelledby goes to the radiogroup itself, and aria-label becomes the
// group's label, which screen readers read and the page doesn't show.
import { useContext, type ReactNode } from 'react';
import {
  InputWrapperContext,
  Radio,
  VisuallyHidden,
  type RadioGroupProps,
} from '@mantine/core';

// The wrapper's context, with the element `id` as the label that the radiogroup in it names
// itself by
function LabelledBy({ id, children }: { id: string; children: ReactNode }) {
  const wrapper = useContext(InputWrapperContext);
  return (
    <InputWrapperContext.Provider value={{ ...wrapper, labelId: id }}>
      {children}
    </InputWrapperContext.Provider>
  );
}

export default function CustomRadioGroup({
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  label,
  labelProps,
  ...props
}: RadioGroupProps) {
  if (ariaLabelledBy) {
    return (
      <Radio.Group
        {...props}
        label={label}
        labelProps={labelProps}
        inputContainer={(children) => (
          <LabelledBy id={ariaLabelledBy}>{children}</LabelledBy>
        )}
      />
    );
  }
  return label === undefined && ariaLabel ? (
    <Radio.Group
      {...props}
      label={<VisuallyHidden>{ariaLabel}</VisuallyHidden>}
      // A block, so the hidden label adds no line above the radios
      labelProps={{ ...labelProps, style: { display: 'block' } }}
    />
  ) : (
    <Radio.Group {...props} label={label} labelProps={labelProps} />
  );
}

import React, { forwardRef, useState, type ReactNode } from 'react';
import { JsonInput } from '@mantine/core';
import { invalidJson } from '@microquant/model/dashboards/utils/variable-error';

interface CustomJsonInputProps
  extends Omit<
    React.ComponentPropsWithoutRef<'textarea'>,
    'onChange' | 'defaultValue'
  > {
  label?: React.ReactNode;
  placeholder?: string | undefined;
  value?: string;
  onChange?(value: string): void;
  error?: ReactNode | undefined;
  required?: boolean;
  withAsterisk?: boolean;
}

const CustomJsonInput = forwardRef<HTMLTextAreaElement, CustomJsonInputProps>(
  (
    {
      value: initValue,
      onChange: initOnChange,
      label,
      placeholder,
      required,
      withAsterisk,
      error,
      onBlur: initOnBlur,
      ...props
    },
    ref
  ) => {
    const [internalValue, setInternalValue] = useState(initValue);
    const value = internalValue;
    const onChange = initOnChange ? initOnChange : setInternalValue;

    return (
      <JsonInput
        ref={ref}
        value={value}
        onChange={setInternalValue}
        label={label}
        placeholder={placeholder}
        formatOnBlur
        autosize
        error={error}
        validationError={invalidJson()}
        onBlur={(e) => {
          onChange(value!);
          initOnBlur && initOnBlur(e);
        }}
        required={required}
        withAsterisk={withAsterisk}
        {...props}
      />
    );
  }
);
CustomJsonInput.displayName = 'CustomJsonInput';

export default CustomJsonInput;

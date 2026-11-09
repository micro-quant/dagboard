import React, { forwardRef, type ReactNode } from 'react';
import {
  Button,
  createPolymorphicComponent,
  VisuallyHidden,
  type ButtonProps,
} from '@mantine/core';
import { useViewportSize } from '@mantine/hooks';

export interface CustomButtonProps extends ButtonProps {
  leftIcon?: React.ReactNode;
  children?: ReactNode;
  onlyIconWhenExtraSmall?: boolean;
  fullWidth?: boolean;
  'data-tour'?: string;
}

const sizes = ['xs', 'sm', 'md', 'lg', 'xl'];

const CustomButton = forwardRef<HTMLButtonElement, CustomButtonProps>(
  (
    {
      color,
      leftIcon,
      variant,
      size: initSize = 'sm',
      children,
      fullWidth,
      onlyIconWhenExtraSmall = false,
      'data-tour': dataTour,
      ...props
    },
    ref
  ) => {
    const { leftSection, rightSection, ...rest } = props;
    const { width } = useViewportSize();
    const sizeIdx = sizes.indexOf(initSize);
    const size = width < 1200 && sizeIdx > 0 ? sizes[sizeIdx - 1] : initSize;
    const onlyDisplayIcon =
      (leftIcon != undefined ||
        leftSection !== undefined ||
        rightSection !== undefined) &&
      onlyIconWhenExtraSmall &&
      width < 1080;

    return onlyDisplayIcon ? (
      <Button
        ref={ref}
        color={color}
        variant={variant}
        size={size}
        fullWidth={fullWidth}
        data-tour={dataTour}
        {...rest}
      >
        {leftIcon || leftSection || rightSection}
        {/* The text it no longer shows stays its name, for a screen reader */}
        {children != null && children !== '' && (
          <VisuallyHidden>{children}</VisuallyHidden>
        )}
      </Button>
    ) : (
      <Button
        ref={ref}
        color={color}
        leftSection={leftIcon || leftSection}
        variant={variant}
        size={size}
        fullWidth={fullWidth}
        data-tour={dataTour}
        rightSection={rightSection}
        {...rest}
      >
        {children}
      </Button>
    );
  }
);
CustomButton.displayName = 'CustomButton';

export default createPolymorphicComponent<'button', CustomButtonProps>(
  CustomButton
);

import { useCallback, useId, useState, type ReactNode } from 'react';
import { Accordion, Box, Input, Space, type InputProps } from '@mantine/core';

import { cv } from '../../utils/constants.ts';
import { wrapperErrorId } from '../../utils/input-error.ts';
import { useOnBlur } from '../ScalarMapInput/hooks/useOnBlur.ts';
import {
  CustomTableCreator,
  type TableCreatorProps,
} from './CustomTableCreator.tsx';

export const CustomTableCreatorInput = ({
  label,
  defaultIsOpen = true,
  footer,
  insetHeader = false,
  error,
  onBlur,
  'data-autofocus': dataAutofocus = false,
  ...rest
}: TableCreatorProps & {
  label: ReactNode;
  defaultIsOpen?: boolean;
  /** Shown under the table, inside the accordion, so that collapsing it hides it too */
  footer?: ReactNode;
  /** Pads the header's label and chevron away from the edges of its hover background */
  insetHeader?: boolean;
  error?: InputProps['error'];
  onBlur?: () => void;
}) => {
  const [value, setValue] = useState<string | null>(
    defaultIsOpen ? 'table' : null
  );

  const blur = useCallback(() => {
    onBlur?.();
  }, [onBlur]);

  const fieldsetRef = useOnBlur(blur, [blur]);

  // The wrapper's id, for its error text, which describes the table and the header that opens it
  const wrapperId = useId();
  const errorId = wrapperErrorId(wrapperId, error);

  return (
    <Box ref={fieldsetRef}>
      <Accordion
        value={value}
        onChange={setValue}
        h="100%"
        styles={{
          control: {
            paddingLeft: insetHeader ? 'var(--mantine-spacing-sm)' : 0,
            paddingRight: insetHeader ? 'var(--mantine-spacing-sm)' : 0,
          },
          chevron: { color: error ? cv.error : undefined },
          item: { borderBottomColor: 'transparent' },
          content: { padding: 0, paddingTop: 4 },
        }}
        style={{ borderBottomColor: error ? cv.error : undefined }}
        {...(dataAutofocus ? { 'data-autofocus': true } : {})}
      >
        <Input.Wrapper id={wrapperId} error={error}>
          <Accordion.Item value="table">
            <Accordion.Control c="dimmed" fz="sm" aria-describedby={errorId}>
              {label ? (
                <Input.Label
                  style={{
                    color: error ? cv.error : undefined,
                  }}
                  sx={{
                    '& .type-hint': {
                      color: error ? cv.error + ' !important' : undefined,
                    },
                  }}
                >
                  {label}
                </Input.Label>
              ) : (
                <Space h="1rem" />
              )}
            </Accordion.Control>
            <Accordion.Panel>
              {value === 'table' && (
                <>
                  <CustomTableCreator
                    error={error}
                    errorId={errorId}
                    {...rest}
                  />
                  {footer}
                </>
              )}
            </Accordion.Panel>
          </Accordion.Item>
        </Input.Wrapper>
      </Accordion>
    </Box>
  );
};

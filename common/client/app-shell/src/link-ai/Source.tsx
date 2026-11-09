// The form's sources, AI credits and the own key, each as a card with its radio.
import type { ReactNode } from 'react';
import { Paper, Radio, rem, Text } from '@mantine/core';
import type { AiSource } from '@microquant/api-core';

/** A source, as a card with its radio, its name and its line. */
export function Source({ value, title, line, checked, disabled, children }: {
  value: AiSource;
  title: string;
  line: ReactNode;
  checked: boolean;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <Paper
      radius="lg"
      px={16}
      py={14}
      bg={checked ? 'var(--app-tint)' : undefined}
      style={{ border: checked ? '1.5px solid var(--mantine-primary-color-filled)' : '1px solid var(--app-control-border)' }}
    >
      <Radio
        value={value}
        disabled={disabled}
        label={<Text span fz={15} fw={650}>{title}</Text>}
        description={line}
        styles={{ description: { fontSize: rem(13.5), lineHeight: 1.5 } }}
      />
      {children}
    </Paper>
  );
}

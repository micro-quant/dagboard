import type { ReactNode } from 'react';
import { Stack, Text } from '@mantine/core';

/**
 * A step's title, with its number before it in a small circle where it has one, as an inline
 * element, so a field's label can be one too, as the repo's URL's is.
 */
export function StepTitle({ number, children }: { number?: number; children: ReactNode }) {
  return (
    <Text component="span" size="sm" fw={600} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      {number !== undefined && (
        <Text
          component="span"
          size="xs"
          fw={700}
          aria-hidden
          data-step-number
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 20,
            height: 20,
            borderRadius: '50%',
            flex: 'none',
            background: 'var(--app-tint, var(--mantine-color-default-hover))',
            color: 'var(--mantine-color-anchor)',
          }}
        >
          {number}
        </Text>
      )}
      {children}
    </Text>
  );
}

/** A step of Share via git: its title, numbered where it's one of the steps to take, then its content. */
export function Step({
  number,
  title,
  children,
}: {
  number?: number;
  title: string;
  children: ReactNode;
}) {
  return (
    <Stack gap={8}>
      <StepTitle number={number}>{title}</StepTitle>
      {children}
    </Stack>
  );
}

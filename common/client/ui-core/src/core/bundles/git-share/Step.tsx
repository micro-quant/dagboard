import type { ReactNode } from 'react';
import { Stack, Text } from '@mantine/core';

/** A step of Share via git under the ways to publish: its title, then its content. */
export function Step({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <Stack gap={6}>
      <Text size="sm" fw={600}>
        {title}
      </Text>
      {children}
    </Stack>
  );
}

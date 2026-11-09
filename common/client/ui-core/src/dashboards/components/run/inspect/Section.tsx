import type { ReactNode } from 'react';
import { Stack, Text } from '@mantine/core';

/** The drawer's first line: what it shows, and from which run */
export function Intro({ children }: { children: string }) {
  return (
    <Text size="sm" c="dimmed" data-tour="inspect-intro">
      {children}
    </Text>
  );
}

/** A box's or a wire's state, in words, with the state its tests and tours read */
export function StateLine({ label, state }: { label: string; state: string }) {
  return (
    <Text size="sm" fw={500} data-tour="inspect-state" data-state={state}>
      {label}
    </Text>
  );
}

/**
 * A section, with a line under its title that says what it shows. Its title is a level-3 heading,
 * under the drawer's, so that a screen reader moves from section to section.
 */
export function Section({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <Stack gap="xs" data-tour="inspect-section">
      <Stack gap={0}>
        <Text component="h3" fw={600}>
          {title}
        </Text>
        <Text size="xs" c="dimmed">
          {description}
        </Text>
      </Stack>
      {children}
    </Stack>
  );
}

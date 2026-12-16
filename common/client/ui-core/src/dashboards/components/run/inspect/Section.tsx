import type { ReactNode } from 'react';
import { Group, Stack, Text } from '@mantine/core';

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
  action,
  children,
}: {
  title: string;
  description: string;
  /** What acts on the section's content, at its title's end, such as a button */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Stack gap="xs" data-tour="inspect-section">
      <Group justify="space-between" align="flex-end" wrap="nowrap" gap="sm">
        <Stack gap={0} miw={0}>
          <Text component="h3" fw={600}>
            {title}
          </Text>
          <Text size="xs" c="dimmed">
            {description}
          </Text>
        </Stack>
        {action}
      </Group>
      {children}
    </Stack>
  );
}

// The parts a Settings section is made of: a one-line
// intro under its title, its groups with a rule between them, each control with one line of text
// under its label in place of an info icon, and, where a group is a thing the user acts on, such as
// the account the user is signed in with, a card with its title, one line of text and its buttons,
// all in one style.
import type { ReactNode } from 'react';
import {
  Box,
  Button,
  Paper,
  Text,
  type ButtonProps,
  type ElementProps,
} from '@mantine/core';

import { useBusyFocus } from '../hooks/useBusyFocus.ts';

// Between a section's groups, a shade lighter than the controls' borders
export const SETTINGS_RULE =
  '1px solid light-dark(var(--mantine-color-gray-2), var(--mantine-color-dark-5))';

/** The line under a section's title, which says what it's for. */
export function SectionIntro({ children }: { children: ReactNode }) {
  return (
    <Text size="sm" c="dimmed" mb="xs">
      {children}
    </Text>
  );
}

/** One of a section's groups, with a rule above it. */
export function SettingsGroup({ children }: { children: ReactNode }) {
  return (
    <Box py="md" style={{ borderTop: SETTINGS_RULE }}>
      {children}
    </Box>
  );
}

interface SettingsCardProps {
  title: string;
  /** Its one line, such as what a backup holds, or where the workspace is kept. */
  text: ReactNode;
  /** Its buttons, as `CardButton`s. */
  buttons?: ReactNode;
  /** What it shows under its buttons, such as a sync's state or a field. */
  children?: ReactNode;
  'data-testid'?: string;
}

/** A group as a card: its title, its line, its buttons, then the rest. */
export function SettingsCard({
  title,
  text,
  buttons,
  children,
  'data-testid': testId,
}: SettingsCardProps) {
  return (
    <Paper
      component="section"
      aria-label={title}
      withBorder
      radius="lg"
      px="md"
      py="sm"
      data-testid={testId}
      data-settings-card=""
    >
      <Text size="sm" fw={600}>
        {title}
      </Text>
      <Text size="xs" c="dimmed" mt={2}>
        {text}
      </Text>
      {buttons && (
        <Box mt="sm" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {buttons}
        </Box>
      )}
      {children}
    </Paper>
  );
}

/**
 * A card's button, in the one style every card's buttons have. It takes back the focus that the
 * browser takes from it while it's busy or disabled, as Sync now is while it syncs.
 */
export function CardButton(
  props: ButtonProps & ElementProps<'button', keyof ButtonProps>
) {
  const ref = useBusyFocus(Boolean(props.loading || props.disabled));
  return <Button ref={ref} variant="default" size="xs" fw={500} {...props} />;
}

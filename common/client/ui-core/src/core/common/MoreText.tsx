// A line of guidance with a "Learn more" link after it, which shows a longer explanation under the
// line, and "Show less", which hides it again: what to do next stays short, and whoever wants the
// why is a click away. The explanation stays in the page while hidden, so the page's find finds it.
import { useId, useState, type ReactNode } from 'react';
import { Anchor, Box, Collapse, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

export function MoreText({
  line,
  children,
  testId,
}: {
  /** The line that shows, in a sentence. */
  line: ReactNode;
  /** The explanation that Learn more shows under it. */
  children: ReactNode;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <Box data-testid={testId}>
      <Text size="xs" c="dimmed">
        {line}{' '}
        <Anchor
          component="button"
          type="button"
          size="xs"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((shown) => !shown)}
        >
          {open ? t('Show less') : t('Learn more')}
        </Anchor>
      </Text>
      <Collapse expanded={open} id={id}>
        <Text size="xs" c="dimmed" pt={4}>
          {children}
        </Text>
      </Collapse>
    </Box>
  );
}

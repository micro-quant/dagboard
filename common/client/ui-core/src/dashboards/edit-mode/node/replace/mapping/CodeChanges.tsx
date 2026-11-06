import { t } from '@microquant/model/core/i18n/locale';
import { useState } from 'react';
import { Button, Code, Group, ScrollArea, Stack, Text } from '@mantine/core';

import { useCodeDiff, type CodeDiff } from './useCodeDiff.ts';

// The diff wraps long lines, so a change at a long line's end is in view
const WRAPPED = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } as const;

/** View changes: the two bricks' code, line by line, where the backend gives both. */
export function CodeChanges({ from, to }: { from: string; to: string }) {
  const [shown, setShown] = useState(false);
  const diff = useCodeDiff(from, to, shown);
  return (
    <Stack gap="xs">
      <Group>
        <Button variant="subtle" size="xs" onClick={() => setShown(!shown)}>
          {shown ? t('Hide changes') : t('View changes')}
        </Button>
      </Group>
      {shown && <DiffView diff={diff} />}
    </Stack>
  );
}

function DiffView({ diff }: { diff: CodeDiff }) {
  switch (diff.kind) {
    case 'loading':
      return null;
    case 'diff':
      return (
        <ScrollArea.Autosize mah={320} type="auto">
          <Code block data-testid="replace-diff" style={WRAPPED}>
            {diff.diff}
          </Code>
        </ScrollArea.Autosize>
      );
    case 'too-long':
      return <NoDiff>{t('The code is too long to compare here.')}</NoDiff>;
    case 'run-only':
      return <NoDiff>{diff.note}</NoDiff>;
    case 'unavailable':
      return (
        <NoDiff>
          {t("One of these bricks' code isn't available here, as a brick another org shares isn't.")}
        </NoDiff>
      );
  }
}

function NoDiff({ children }: { children: string }) {
  return (
    <Text size="sm" c="dimmed">
      {children}
    </Text>
  );
}

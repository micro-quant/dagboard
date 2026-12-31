// A graph box's head in the full view, as dagboard.ai's canvas draws it.
import type { ReactNode } from 'react';
import { Badge, Box, Group, Text } from '@mantine/core';
import CustomIcon, {
  type CustomIconProps,
} from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import { RunningDot } from '../components/run/RunningMark.tsx';
import { kindColor, type BoxKind } from './box-kind.ts';
import { BOX_HEAD } from './runtime-box.ts';

interface BoxHeadProps {
  /** Its kind's icon, which a dot replaces while it runs */
  icon: CustomIconProps['icon'];
  boxKind: BoxKind;
  running: boolean;
  name: string;
  line: string;
  /** Queued or cancelled, its name dimmed */
  dimmed: boolean;
  /** An input's head is a pill's, padded more */
  isInput: boolean;
  /** Its brick's language, where the app runs more than one */
  language?: string;
  /** Its mark, as a compute error's */
  mark: ReactNode;
  /** The editor's controls at its end */
  controls?: ReactNode;
  /**
   * Whether it's a brick with code to show, which a click on the box shows in its run details:
   * marked at its end, so that the code behind each brick is plain to see
   */
  code?: boolean;
}

/**
 * The full view's head: its kind's icon, or a dot while it runs, its name and the line under it,
 * its language's badge, its mark and the editor's controls
 */
export function BoxHead({
  icon,
  boxKind,
  running,
  name,
  line,
  dimmed,
  isInput,
  language,
  mark,
  controls,
  code = false,
}: BoxHeadProps) {
  return (
    <Group gap={8} wrap="nowrap" h={BOX_HEAD - 3} px={isInput ? 16 : 12}>
      {running ? (
        <RunningDot />
      ) : (
        // In its kind's colour, as its brick's icon
        <CustomIcon icon={icon} size="sm" color={kindColor(boxKind)} />
      )}
      <Box miw={0} style={{ flex: '1 1 auto' }}>
        <Text
          size="sm"
          fw={600}
          lh={1.3}
          truncate="end"
          c={dimmed ? 'dimmed' : undefined}
        >
          {name}
        </Text>
        <Text size="xs" c="dimmed" lh={1.3} truncate="end">
          {line}
        </Text>
      </Box>
      {language !== undefined && (
        // Its brick's language, where the app runs more than one
        <Badge
          size="xs"
          variant="light"
          color="gray"
          data-testid="brick-language"
          style={{ flexShrink: 0 }}
        >
          {language}
        </Badge>
      )}
      {mark}
      {code && <CodeMark />}
      {controls}
    </Group>
  );
}

/**
 * The mark of a brick with code: not a control of its own, since a click on it is the box's, which
 * shows the code in the box's run details, and the box's description says so to a screen reader
 */
export function CodeMark({ compact = false }: { compact?: boolean }) {
  const size = compact ? 18 : 22;
  return (
    <Box
      aria-hidden
      data-testid="box-code-mark"
      style={{
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        borderRadius: compact ? 5 : 6,
        color: 'var(--mantine-color-dimmed)',
        border: '1px solid var(--mantine-color-default-border)',
        backgroundColor: 'var(--mantine-color-body)',
      }}
    >
      <CustomIcon icon="tabler:code" size="xs" />
    </Box>
  );
}

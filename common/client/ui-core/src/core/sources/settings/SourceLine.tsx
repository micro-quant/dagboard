// The parts every row of Settings' Sources is made of: the row, with its rule, its one line, and
// what a click on the line shows under it.
import type { ReactNode, Ref } from 'react';
import {
  Box,
  Group,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import { SETTINGS_RULE } from '../../user-settings/SettingsParts.tsx';

interface SourceLineProps {
  /** What shows before the name: the access's icon. */
  access: ReactNode;
  name: string;
  kind: string;
  version?: string;
  /** Why the source needs the user, such as an error, as its warning icon says it. */
  attention?: string;
  /** Whether a click shows the rest, and whether it shows. Without it, the line is all there is. */
  opened?: boolean;
  onToggle?: () => void;
  /** The line's button, where a click shows the rest. */
  lineRef?: Ref<HTMLButtonElement>;
}

/** A source's one line: its access, then its name, kind and version, such as `brickutils · Built in · 2026.11.0`. */
export function SourceLine({
  access,
  name,
  kind,
  version,
  attention,
  opened,
  onToggle,
  lineRef,
}: SourceLineProps) {
  const line = (
    <Group gap={6} wrap="nowrap" px="sm" py={6}>
      {/* A line with nothing more to show keeps the chevron's room, so the names line up */}
      {opened === undefined ? (
        <Box w="1rem" style={{ flexShrink: 0 }} />
      ) : (
        <CustomIconWrapper
          icon={opened ? 'tabler:chevron-down' : 'tabler:chevron-right'}
          size="xs"
          style={{ flexShrink: 0 }}
        />
      )}
      {access}
      <Text size="sm" truncate miw={0} flex={1} data-testid="source-line">
        <span data-testid="source-name">{name}</span>
        <Text span c="dimmed" inherit>
          {' · '}
          {kind}
          {version !== undefined && (
            <>
              {' · '}
              <span data-testid="source-version">{version}</span>
            </>
          )}
        </Text>
      </Text>
      {attention !== undefined && (
        <Tooltip label={attention} withArrow multiline maw={320}>
          <Box
            component="span"
            role="img"
            aria-label={attention}
            c="red"
            data-testid="source-attention"
            style={{ display: 'inline-flex', flexShrink: 0 }}
          >
            <CustomIconWrapper icon="tabler:alert-circle" size="xs" />
          </Box>
        </Tooltip>
      )}
    </Group>
  );
  if (onToggle === undefined) return line;
  return (
    <UnstyledButton
      ref={lineRef}
      w="100%"
      aria-expanded={opened}
      onClick={onToggle}
      data-testid="source-toggle"
    >
      {line}
    </UnstyledButton>
  );
}

/** A row of the list, with a rule between it and the one above. */
export function ListRow({
  children,
  ...data
}: {
  children: ReactNode;
  'data-testid': string;
  'data-source': string;
}) {
  return (
    <Box {...data} style={{ borderTop: SETTINGS_RULE, marginTop: -1 }}>
      {children}
    </Box>
  );
}

/** What the rest of a row holds, under its line: shown once the line is clicked, and kept while hidden. */
export function RowDetails({
  shown,
  children,
}: {
  shown: boolean;
  children: ReactNode;
}) {
  return (
    <Stack
      gap={6}
      pl={40}
      pr="sm"
      pb="sm"
      data-testid="source-details"
      style={shown ? undefined : { display: 'none' }}
    >
      {children}
    </Stack>
  );
}

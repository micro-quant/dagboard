import { t } from '@microquant/model/core/i18n/locale';
import { memo, type CSSProperties } from 'react';
import { Box, CloseButton, Group, Paper, Text } from '@mantine/core';
import { useLocalStorage } from '@mantine/hooks';

import type { NodeRunState } from '../providers/DagboardProvider/utils/runProgress.ts';
import { KIND_LABELS, kindTint, type BoxKind } from './box-kind.ts';
import { runStateBorder, runStateTint } from './run-state-style.ts';

const SWATCH: CSSProperties = {
  boxSizing: 'border-box',
  width: 12,
  height: 10,
  borderRadius: 3,
  flexShrink: 0,
};

const STATES = ['done', 'running', 'queued', 'failed'] as const satisfies NodeRunState[];

/**
 * The legend's words, which it lists in a line, so each in the case its language writes it there:
 * lowercase in English, but for the product names, and German's nouns capitalised
 */
const STATE_WORDS: Record<(typeof STATES)[number], string> = {
  get done() {
    return t('done');
  },
  get running() {
    return t('running');
  },
  get queued() {
    return t('queued');
  },
  get failed() {
    return t('failed');
  },
};
const KIND_WORDS: Record<BoxKind, string> = {
  get inputWidget() {
    return t('input');
  },
  function: KIND_LABELS.function,
  link: KIND_LABELS.link,
  get vizWidget() {
    return t('chart');
  },
};

/**
 * The kinds, in the order the data goes through them, a Link Brick's, which fetches it, before a
 * Logic Brick's
 */
const KINDS: BoxKind[] = ['inputWidget', 'link', 'function', 'vizWidget'];

/** Where the viewer's choice to show the compact graph's colours is kept, in this browser */
export const KIND_LEGEND_KEY = 'dagboard-graph-kind-legend';

/**
 * The graph's caption, a line over it, as dagboard.ai's canvas draws it: that it's
 * read-only and Edit changes it, or while `editing`, how to connect, then its legend, each state's
 * tint and border, and an input as a pill. Compact, where the boxes have their kind's colour, each
 * state's border alone. The editor has it too, over the same boxes.
 * Where the two don't fit on one line, as on a phone or in a narrow pane, the legend wraps under
 * the caption, and its own items wrap too, so neither is cut short.
 */
function GraphLegend({
  compact = false,
  editing = false,
}: {
  compact?: boolean;
  editing?: boolean;
}) {
  return (
    <Group
      justify="space-between"
      gap="md"
      px="md"
      py={6}
      style={{
        rowGap: 4,
        flex: '0 0 auto',
        borderBottom: '1px solid var(--mantine-color-default-border)',
        background: 'var(--mantine-color-body)',
      }}
    >
      <Text size="xs" c="dimmed">
        <Text span inherit fw={600} c="var(--mantine-color-text)">
          {t('Graph')}
        </Text>
        {` · ${
          editing
            ? t('editing. Drag from an output to an input to connect them.')
            : t('read-only. Turn on Edit to change it.')
        }`}
      </Text>
      <Group
        component="ul"
        aria-label={t('Legend')}
        gap={12}
        m={0}
        p={0}
        data-tour="dagboard-graph-legend"
        style={{ listStyle: 'none', rowGap: 4 }}
      >
        {STATES.map((state) => (
          <Item
            key={state}
            swatch={{
              border: runStateBorder(state),
              background: compact ? undefined : runStateTint(state),
            }}
            label={STATE_WORDS[state]}
          />
        ))}
        {!compact && (
          <Item
            swatch={{
              width: 14,
              borderRadius: 5,
              border: runStateBorder(undefined),
            }}
            label={KIND_WORDS.inputWidget}
          />
        )}
      </Group>
    </Group>
  );
}

/** Whether the compact graph shows its colours' legend: until the viewer hides it, in this browser */
export function useKindLegend() {
  return useLocalStorage<boolean>({
    key: KIND_LEGEND_KEY,
    defaultValue: true,
    getInitialValueInEffect: false,
  });
}

/**
 * The compact graph's colours: each kind's, for the graph's top right corner, until the
 * viewer hides them, which its control (RuntimeGraph's KindLegendToggle) undoes. A Link Brick's shows where
 * the graph has one.
 */
export function GraphKindLegend({ link = false }: { link?: boolean }) {
  const [shown, setShown] = useKindLegend();
  if (!shown) {
    return null;
  }
  return (
    <Paper
      withBorder
      shadow="xs"
      radius="md"
      py={4}
      pl={10}
      pr={4}
      data-tour="dagboard-graph-kinds"
    >
      <Group gap={8} wrap="nowrap">
        <Group
          component="ul"
          aria-label={t('Box colors')}
          wrap="nowrap"
          gap={12}
          m={0}
          p={0}
          style={{ listStyle: 'none' }}
        >
          {KINDS.filter((kind) => link || kind !== 'link').map((kind) => (
            <Item
              key={kind}
              swatch={{
                border: '1px solid var(--mantine-color-default-border)',
                backgroundColor: 'var(--mantine-color-body)',
                backgroundImage: `linear-gradient(${kindTint(kind)}, ${kindTint(kind)})`,
              }}
              label={KIND_WORDS[kind]}
            />
          ))}
        </Group>
        <CloseButton
          size="sm"
          aria-label={t('Hide the box colors')}
          onClick={() => setShown(false)}
        />
      </Group>
    </Paper>
  );
}

function Item({ swatch, label }: { swatch: CSSProperties; label: string }) {
  return (
    <Group component="li" gap={6} wrap="nowrap">
      <Box aria-hidden style={{ ...SWATCH, ...swatch }} />
      <Text ff="monospace" fz={12} c="dimmed" style={{ whiteSpace: 'nowrap' }}>
        {label}
      </Text>
    </Group>
  );
}

export default memo(GraphLegend);

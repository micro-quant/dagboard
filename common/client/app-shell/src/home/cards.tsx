// The picture cards of the home: a card
// with a hairline border that tints on hover, a tile of the panels' grey with the picture, which a
// card without one shows its icon on, tinted, then the title and a line in the monospace font.
import type { ReactNode } from 'react';
import { Box, rem, Text } from '@mantine/core';
import { createStyles } from '@mantine/emotion';
import type { PreviewChart } from '../preview.ts';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

/** A dagboard's icon, when it has none of its own. */
export const DAGBOARD_ICON = 'tabler:layout-dashboard';

const CHART_ICONS: Record<PreviewChart, string> = {
  lines: 'tabler:chart-line',
  candles: 'tabler:chart-candle',
  bars: 'tabler:chart-bar',
  heatmap: 'tabler:chart-grid-dots',
  rings: 'tabler:chart-pie',
  points: 'tabler:chart-scatter',
};

/** The icon of a sample whose picture is this chart, or a dagboard's. */
export const chartIcon = (chart: PreviewChart | undefined) => (chart === undefined ? DAGBOARD_ICON : CHART_ICONS[chart]);

/** The canvas's colours, as variables of the card, and their dark counterparts. */
const LIGHT = {
  '--card-line': '#E2E8EA',
  '--card-hover-line': '#9CC9CB',
  '--card-tile': '#F4F7F7',
  '--card-muted': '#6B7D84',
};
const DARK: typeof LIGHT = {
  '--card-line': 'var(--mantine-color-dark-4)',
  '--card-hover-line': '#2F6F73',
  '--card-tile': 'var(--mantine-color-dark-8)',
  '--card-muted': 'var(--mantine-color-dark-2)',
};

/** A sample's tile on the welcome, or a dagboard's. */
export type TileSize = 'small' | 'large';

const TILE = { small: { height: 76, picture: 64 }, large: { height: 104, picture: 88 } };

export const useCardStyles = createStyles((_theme, _params, u) => ({
  card: {
    position: 'relative',
    display: 'block',
    borderRadius: 14,
    border: '1px solid var(--card-line)',
    color: 'var(--mantine-color-text)',
    textDecoration: 'none',
    [u.light]: LIGHT,
    [u.dark]: DARK,
    '&:hover': { borderColor: 'var(--card-hover-line)', color: 'var(--mantine-color-text)' },
  },
  // The card's link, or what it holds when the card is the link
  body: {
    display: 'block',
    padding: 8,
    borderRadius: 13,
    color: 'inherit',
    textDecoration: 'none',
    '&:hover': { textDecoration: 'none' },
  },
  tile: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderRadius: 9,
    backgroundColor: 'var(--card-tile)',
  },
  // A card without a picture: its icon on the primary teal's tint, in the primary's text colour,
  // which is over 3:1 on it in dark too, as the fill isn't
  tinted: {
    backgroundColor: 'var(--app-tint)',
    color: 'var(--mantine-color-anchor)',
  },
  picture: { display: 'block', width: '100%', objectFit: 'contain' },
  title: { padding: '10px 4px 2px', fontWeight: 600, lineHeight: 1.4 },
  line: {
    padding: '2px 4px 4px',
    fontFamily: 'var(--mantine-font-family-monospace)',
    fontSize: rem(11.5),
    color: 'var(--card-muted)',
  },
}));

/**
 * The card's tile: the picture at `src`, or `icon` on a tinted tile, or, while it isn't known yet
 * whether there's a picture, the tile alone. The picture says nothing the title doesn't.
 */
export function CardTile({ src, icon, size, pending = false }: { src?: string; icon: string; size: TileSize; pending?: boolean }) {
  const { classes, cx } = useCardStyles();
  const { height, picture } = TILE[size];
  if (pending) {
    return <Box className={classes.tile} h={height} />;
  }
  return (
    <Box className={cx(classes.tile, src === undefined && classes.tinted)} h={height} data-picture={src === undefined ? 'icon' : 'chart'}>
      {src === undefined ? (
        <CustomIconWrapper icon={icon} size={size === 'large' ? 'xl' : 'lg'} />
      ) : (
        <img className={classes.picture} src={src} alt="" height={picture} style={{ height: picture }} draggable={false} />
      )}
    </Box>
  );
}

/**
 * The card's title, 14 px under a sample's small tile and 14.5 px under a large one. On one line,
 * cut with "…" where it's longer, so `title`, the full name, shows on hover.
 */
export function CardTitle({ size, children, end, title }: { size: TileSize; children: ReactNode; end?: number; title?: string }) {
  const { classes } = useCardStyles();
  return (
    <Text className={classes.title} fz={size === 'large' ? 14.5 : 14} pb={size === 'large' ? 2 : 4} pr={end} miw={0} title={title} truncate>
      {children}
    </Text>
  );
}

/** The card's line, in the monospace font. */
export function CardLine({ children, title }: { children: ReactNode; title?: string }) {
  const { classes } = useCardStyles();
  return (
    <Text component="div" className={classes.line} title={title} truncate>
      {children}
    </Text>
  );
}

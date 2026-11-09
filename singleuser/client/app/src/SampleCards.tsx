// The welcome's row of samples: picture tiles, each a link with the sample's
// picture and title, which imports it the first time and opens it, four in the row, or two on
// a phone, as the grid's container width decides, so there's never a second row. The row has the
// featured samples first. A picture is the app's own samples/<file>.svg, and a sample without one
// shows its chart's icon. While the index loads, the row has a place for each of its tiles, so what's
// under them doesn't move when they show. The gallery of them all is the site's page.
// Under the row, and under the home's, a row of chips for each source the user added whose index
// lists samples, whose code (source-samples.tsx) loads only once there's one. A default source's
// samples are the row's own, so they have none.
import { t } from '@microquant/model/core/i18n/locale';
import { Alert, Box, Button, SimpleGrid, Skeleton, Stack, Text, UnstyledButton } from '@mantine/core';
import { createStyles } from '@mantine/emotion';
import { CardTile, CardTitle, chartIcon, useCardStyles, type TileSize } from '@microquant/app-shell/home/cards.tsx';
import { SAMPLES } from '@microquant/samples';
import { lazyPart } from '@microquant/ui-core/core/common/lazy-part.tsx';
import { useKeptFailure } from '@microquant/ui-core/core/hooks/useKeptFailure.ts';
import { useRetryFocus } from '@microquant/ui-core/core/sources/settings/ListFailure.tsx';
import { useWorkspaceSources } from '@microquant/ui-core/core/sources/workspace-sources.ts';
import { useQuery } from '@tanstack/react-query';
import { Suspense } from 'react';
import { Link } from '@tanstack/react-router';
import { sampleLink, samplesQueryOptions, SAMPLES_URL, welcomeSamples, type Sample } from './samples.ts';

// The welcome's one row: four tiles, or two in a phone's width, as wide as the welcome's column allows
const ROW = 4;
const NARROW_ROW = 2;
const WIDE = 560;
const COMPACT_COLS = { base: NARROW_ROW, [`${WIDE}px`]: ROW };
const SPACING = 14;

// The row's tiles past a phone's two, which a narrower grid hides, so the row stays one
const useRowStyles = createStyles(() => ({
  wideOnly: { [`@container simple-grid (max-width: ${WIDE - 0.02}px)`]: { display: 'none' } },
}));


export function SampleCards() {
  const samples = useQuery(samplesQueryOptions);
  // Shown while Try again reads the index again, which keeps the focus, and once it's read, the
  // focus moves to the first tile
  const failure = useKeptFailure(samples);
  const { list, retried } = useRetryFocus<HTMLDivElement>(samples.data !== undefined, 'a[href]');
  const { classes } = useRowStyles();
  // A tile of the row, or its place, which only a wide grid shows past a phone's two
  const inRow = (at: number) => (at < NARROW_ROW ? undefined : classes.wideOnly);

  if (failure.error !== null) {
    return (
      <Alert color="red" title={t("The samples didn't load")}>
        <Stack gap="xs" align="flex-start">
          <Text size="sm">{failure.error.message}</Text>
          <Button
            size="xs"
            variant="default"
            onClick={() => {
              retried();
              void samples.refetch();
            }}
          >
            {t('Try again')}
          </Button>
        </Stack>
      </Alert>
    );
  }
  if (samples.data === undefined) {
    return (
      <SimpleGrid type="container" cols={COMPACT_COLS} spacing={SPACING}>
        {welcomeSamples(SAMPLES, ROW).map(({ file }, at) => <SampleTilePlace key={file} className={inRow(at)} />)}
      </SimpleGrid>
    );
  }
  return (
    <SimpleGrid ref={list} tabIndex={-1} type="container" cols={COMPACT_COLS} spacing={SPACING}>
      {welcomeSamples(samples.data, ROW).map((sample, at) => <SampleTile key={sample.file} sample={sample} className={inRow(at)} />)}
    </SimpleGrid>
  );
}

/** The sample's picture on its tile. */
function SamplePicture({ sample, size }: { sample: Sample; size: TileSize }) {
  return <CardTile src={sample.preview === undefined ? undefined : `${SAMPLES_URL}${sample.preview}`} icon={chartIcon(sample.chart)} size={size} />;
}

/** A tile's place while the samples load: a skeleton as tall as the tile. */
function SampleTilePlace({ className }: { className?: string }) {
  const { classes, cx } = useCardStyles();
  return (
    <Skeleton radius={14} className={className} data-testid="sample-tile-place">
      <Box className={cx(classes.card, classes.body)}>
        <CardTile icon="" size="small" pending />
        <CardTitle size="small">{'\u00a0'}</CardTitle>
      </Box>
    </Skeleton>
  );
}

/** A sample as a link that opens it, with its picture and its title; its line is its tooltip. */
function SampleTile({ sample, className }: { sample: Sample; className?: string }) {
  const { classes, cx } = useCardStyles();
  return (
    // No preload, since opening a sample imports it
    <UnstyledButton
      component={Link}
      to={sampleLink(sample)}
      preload={false}
      className={cx(classes.card, classes.body, className)}
      title={sample.line}
      data-testid="sample-tile"
    >
      <SamplePicture sample={sample} size="small" />
      <CardTitle size="small">{sample.id}</CardTitle>
    </UnstyledButton>
  );
}

// The rows' own code, which only a workspace with such a source loads, as the first visit has none
const SourceRows = lazyPart(() => import('./source-samples.tsx').then(({ SourceRows }) => ({ default: SourceRows })));

/**
 * The samples of the sources the user added whose index lists some, in the sources' order: a
 * row for each source (source-samples.tsx), or nothing while there's none.
 */
export function SourceSamples() {
  const sources = useWorkspaceSources();
  // The default sources' samples are the app's own, which the row above shows
  const withSamples = (sources.data?.sources ?? []).filter((source) => source.kind !== 'browser' && source.kind !== 'default' && (source.samples?.length ?? 0) > 0);
  return withSamples.length === 0 ? null : (
    <Suspense fallback={null}>
      <SourceRows sources={withSamples} />
    </Suspense>
  );
}

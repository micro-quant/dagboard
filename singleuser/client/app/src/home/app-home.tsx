// The app's part of the shared home: dagboard.ai's headline and tagline, with its key word,
// the offer of the browser's language under them, and its samples: the
// welcome's row of picture tiles, the featured sample, which the welcome's Open a sample opens, how
// many the gallery has, which the welcome's See all says, and the
// home's chips, then the samples of the sources the user added. The chips mix the gallery's categories, a
// sample of each in turn, a few of them before All samples. While the index loads,
// each chip has its place, so the dagboards under the row don't move when the chips show. It loads
// nothing from another host: the samples are the app's own files, and the icons are in the app's
// subset. Once it shows, it takes over from the first visit's copy of the home in index.html
// (prerendered-home.ts).
import { Button, Skeleton } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import { chartIcon } from '@microquant/app-shell/home/cards.tsx';
import { useSampleChipStyles } from '@microquant/app-shell/home/SamplesRow.tsx';
import { Key } from '@microquant/app-shell/Key.tsx';
import { usePromptText } from '@microquant/app-shell/Prompt.tsx';
import { HOME_CHIPS, mixedSamples, SAMPLES } from '@microquant/samples';
import type { HomeSlot } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { tNodes } from '@microquant/ui-kit/core/i18n/useT.ts';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { rememberHome, takeOverPrerenderedHome } from '../prerendered-home.ts';
import { SampleCards, SourceSamples } from '../SampleCards.tsx';
import { sampleLink, samplesQueryOptions, welcomeSamples } from '../samples.ts';
import { GALLERY } from '../site-pages.ts';
import { LanguageOffer } from './language-offer.tsx';

/** The index's count, or, while it loads, the count of the samples the app was built with, which it lists. */
function useSampleCount(): number {
  return useQuery(samplesQueryOptions).data?.length ?? SAMPLES.length;
}


function SampleChips() {
  const samples = useQuery(samplesQueryOptions);
  const { classes } = useSampleChipStyles();
  return (
    <>
      {samples.isPending
        ? mixedSamples(SAMPLES).slice(0, HOME_CHIPS).map((sample) => (
            <Skeleton key={sample.file} radius="xl" w="auto" aria-hidden>
              <Button component="span" variant="default" radius="xl" className={classes.chip} leftSection={<CustomIconWrapper icon={chartIcon(undefined)} size="xs" />}>
                {sample.id}
              </Button>
            </Skeleton>
          ))
        : mixedSamples(samples.data ?? []).slice(0, HOME_CHIPS).map((sample) => (
            // No preload, since opening a sample imports it
            <Button
              key={sample.file}
              component={Link}
              to={sampleLink(sample)}
              preload={false}
              variant="default"
              radius="xl"
              className={classes.chip}
              leftSection={<CustomIconWrapper icon={chartIcon(sample.chart)} size="xs" className={classes.chipIcon} />}
            >
              {sample.id}
            </Button>
          ))}
    </>
  );
}

/**
 * The sample the welcome's Open a sample opens: the first of its row, from the index the app was
 * built with, so the first visit's copy of the home links it too.
 */
const FEATURED = welcomeSamples(SAMPLES, 1)[0];

export const APP_HOME: HomeSlot = {
  hero: {
    get title() {
      return t('What do you want to dagboard?');
    },
    get subtitle() {
      return <>{tNodes('Build {intelligible} apps by assembling code bricks.', { intelligible: <Key>{t('intelligible')}</Key> })}</>;
    },
  },
  samples: {
    gallery: GALLERY,
    ...(FEATURED !== undefined && { featured: { to: sampleLink(FEATURED) } }),
    useCount: useSampleCount,
    Cards: SampleCards,
    Chips: SampleChips,
    Sources: SourceSamples,
  },
  // The first welcome's offer of the browser's language
  HeroNote: LanguageOffer,
  shown: (welcome) => {
    rememberHome(welcome);
    takeOverPrerenderedHome(usePromptText.getState());
  },
};

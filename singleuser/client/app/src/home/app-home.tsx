// The app's part of the shared home: dagboard.ai's headline and tagline, with its key word,
// the offer of the browser's language under them, and its samples: the
// welcome's row of picture tiles, how many the gallery has, which the welcome's See all says, and the
// home's chips, then the samples of the sources the user added. The chips mix the gallery's categories, a
// sample of each in turn, a few of them before All samples. While the index loads,
// each chip has its place, so the dagboards under the row don't move when the chips show. It loads
// nothing from another host: the samples are the app's own files, and the icons are in the app's
// subset. Once it shows, it takes over from the first visit's copy of the home in index.html
// (prerendered-home.ts). The welcome also has the launch's banner on its days (launch-banner.tsx),
// Open a sample at the start of its chips, which opens the featured sample, what to expect under them
// (trust-line.tsx), and the community's links at its end (community.tsx).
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
import { Community } from './community.tsx';
import { LanguageOffer } from './language-offer.tsx';
import { LaunchBannerNote } from './launch-banner.tsx';
import { TrustLine } from './trust-line.tsx';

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
 * The sample that Open a sample opens: the first of the welcome's row, from the index the app was
 * built with, so the first visit's copy of the home links it too.
 */
const FEATURED = welcomeSamples(SAMPLES, 1)[0];

/**
 * The welcome's primary button beside its chips, which opens the featured sample, so a first visit
 * is one click from a dagboard that computes, with no AI to set up; or the gallery, with none.
 */
function OpenSample() {
  const to = FEATURED === undefined ? GALLERY : { to: sampleLink(FEATURED) };
  return (
    <Button
      component={Link}
      {...to}
      preload={false}
      radius="xl"
      h={40}
      px={16}
      fz="sm"
      leftSection={<CustomIconWrapper icon="tabler:player-play" size="sm" />}
      data-testid="open-a-sample"
    >
      {t('Open a sample')}
    </Button>
  );
}

export const APP_HOME: HomeSlot = {
  hero: {
    get title() {
      return <>{tNodes('Build {intelligible} apps by assembling code bricks.', { intelligible: <Key>{t('intelligible')}</Key> })}</>;
    },
    get subtitle() {
      return t('Turn a notebook, script or spreadsheet into a data app that runs in your browser.');
    },
  },
  samples: { gallery: GALLERY, useCount: useSampleCount, Cards: SampleCards, Chips: SampleChips, Sources: SourceSamples },
  // The first welcome's offer of the browser's language
  HeroNote: LanguageOffer,
  Banner: LaunchBannerNote,
  PromptAction: OpenSample,
  UnderPrompt: TrustLine,
  End: Community,
  shown: (welcome) => {
    rememberHome(welcome);
    takeOverPrerenderedHome(usePromptText.getState());
  },
};

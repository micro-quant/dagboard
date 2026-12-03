// The home's first visit, while the workspace has no dagboard, or when the app opens at the home
// and Settings → Home's start page is Welcome.
//
// It shows the edition's headline and the line under it, such as dagboard.ai's; the prompt, large,
// and the chips under it; one row of the edition's samples to open, when it has some, with "See
// all N samples", the gallery, at its right, and the samples of the sources the user added; and
// "New here?", what a dagboard is in four steps, always. The edition may add a banner at the top, a
// button at the start of the chips, what it shows under them, and a section at the end, such as
// dagboard.ai's launch banner, Open a sample, what to expect and its community's links.
//
// Make, for a new dagboard or brick, is in the sidebar, and the AI is its Link AI.
//
// Its sizes and spacing: a large headline with room above it, the chips as pills, and "New here?"
// as a tinted panel with the steps as cards. The prompt types out suggestions while it's empty.
import { t } from '@microquant/model/core/i18n/locale';
import { useMemo, type ComponentType } from 'react';
import { Anchor, Box, Button, Group, Paper, ScrollArea, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import useOverlayStore from '@microquant/ui-core/core/hooks/useOverlayStore.ts';
import { useShellSlots, type HomeSamples } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { useScope } from '@microquant/ui-core/core/tenant/TenantProvider.tsx';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { useLocaleChoice } from '@microquant/ui-kit/core/i18n/useT.ts';
import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';
import { Link } from '@tanstack/react-router';
import { Prompt } from '../Prompt.tsx';
import { suggestions } from './suggestions.ts';

/** What a dagboard is, in four steps. */
const steps = () => [
  { title: t('Describe it'), text: t('Say what you want, or drop in a notebook, spreadsheet or script.') },
  { title: t('Make the bricks'), text: t('AI creates only the bricks you need, or you code them in Python.') },
  { title: t('Assemble the app'), text: t('Put the bricks together into an app, with inputs, tables and charts.') },
  { title: t('Play with it'), text: t('Change an input, and only what depends on it runs again.') },
];

export function Welcome() {
  const { home } = useShellSlots();
  // In the chosen language, typed out afresh when it changes
  const { language } = useLocaleChoice();
  const suggested = useMemo(() => suggestions(), [language]);
  // The headline without the edition's own
  const { title = t('What do you want to build?'), subtitle } = home?.hero ?? {};
  const { HeroNote, Banner, PromptAction, UnderPrompt, End } = home ?? {};

  return (
    <ScrollArea h="100%" w="100%" scrollbars="y">
      <Box maw={828} mx="auto" px="lg" pt={{ base: 40, sm: 76 }} pb={40} pos="relative">
        {/* In the room above the headline, so nothing moves as it shows */}
        {Banner !== undefined && (
          <Box pos="absolute" top={{ base: 4, sm: 20 }} left={0} right={0} px="lg" style={{ zIndex: 1 }}>
            <Banner />
          </Box>
        )}
        <Stack gap={0}>
          <Stack gap={14} align="center" ta="center" pos="relative">
            <Title order={1} fz="clamp(34px, 4vw, 50px)" lh={1.05} lts="-0.035em">
              {title}
            </Title>
            {subtitle !== undefined && (
              <Text fz={17} c="dimmed" maw={560}>
                {subtitle}
              </Text>
            )}
            {/* In the room above the prompt, so nothing moves as it shows */}
            {HeroNote !== undefined && (
              <Box pos="absolute" top="calc(100% + 6px)" left={0} right={0}>
                <HeroNote />
              </Box>
            )}
          </Stack>
          <Stack gap={18} w="100%" mt={32}>
            <Prompt size="large" suggestions={suggested} />
            <Chips Action={PromptAction} />
            {UnderPrompt !== undefined && <UnderPrompt />}
          </Stack>
          {home?.samples && <Samples samples={home.samples} />}
          <NewHere />
          {End !== undefined && <End />}
        </Stack>
      </Box>
    </ScrollArea>
  );
}

/**
 * The edition's samples, in one row, with "See all N samples", which opens the gallery, then the
 * samples of the sources the user added.
 */
function Samples({ samples: { gallery, useCount, Cards, Sources } }: { samples: HomeSamples }) {
  const count = useCount();
  return (
    <Stack component="section" aria-labelledby="welcome-samples" gap={14} mt={40}>
      <Group justify="space-between" align="baseline">
        <Title order={2} fz={16} fw={650} lts={0} id="welcome-samples">
          {t('Or open a sample')}
        </Title>
        <Anchor component={Link} {...gallery} size="sm" fw={500}>
          {t('See all {count, plural, one {# sample} other {# samples}}', { count })}
        </Anchor>
      </Group>
      <Cards />
      {Sources !== undefined && <Sources />}
    </Stack>
  );
}

/**
 * Where to start from, under the prompt: the edition's `Action`, if any, then a notebook, a Python app
 * or a spreadsheet, which ui-core's conversion takes and asks for an AI first, or nothing, in a new
 * dagboard in edit mode.
 */
function Chips({ Action }: { Action?: ComponentType }) {
  const scope = useScope();
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  const convert = () => setActiveOverlay({ type: 'convertCode' });
  // Pills, 40 px high, with the icons in the primary colour
  const chip = { variant: 'default', radius: 'xl', h: 40, px: 14, fz: 'sm', fw: 400 } as const;
  const icon = (name: string) => <CustomIconWrapper icon={name} size="sm" color="var(--mantine-primary-color-filled)" />;

  return (
    <Group justify="center" gap={8}>
      {Action !== undefined && <Action />}
      <Button {...chip} leftSection={icon('tabler:notebook')} onClick={convert}>
        {t('Upgrade a notebook')}
      </Button>
      <Button {...chip} leftSection={icon('tabler:brand-python')} onClick={convert}>
        {t('Port a Python app')}
      </Button>
      <Button {...chip} leftSection={icon('tabler:file-spreadsheet')} onClick={convert}>
        {t('Upgrade a spreadsheet')}
      </Button>
      {/* A new dagboard opens empty, in edit mode, and is stored on Save */}
      <Button {...chip} leftSection={icon('tabler:hammer')} component={Link} to={scope.links.dashboard(undefined, scope.privateBucket, NEW_PAGE_ID)}>
        {t('DIY from scratch')}
      </Button>
    </Group>
  );
}

/** What a dagboard is: a tinted panel, with the steps as cards. */
function NewHere() {
  return (
    <Paper
      component="section"
      aria-labelledby="new-here"
      radius="lg"
      mt={28}
      px={20}
      pt={18}
      pb={20}
      bg="var(--app-tint)"
      style={{ border: '1px solid var(--app-tint-border)' }}
    >
      <Stack gap={4}>
        <Text component="div" fz={15} fw={650}>
          <Title order={2} id="new-here" display="inline" fz="inherit" fw="inherit" lts={0}>
            {t('New here?')}
          </Title>{' '}
          {t('A dagboard is a data app built by assembling bricks with Python inside.')}
        </Text>
        <Text size="sm" c="dimmed">
          {t('The workflow is transparent, and everything in it can be extended.')}
        </Text>
      </Stack>
      <SimpleGrid component="ol" cols={{ base: 1, xs: 2, sm: 4 }} spacing={10} mt={16} mb={0} p={0} style={{ listStyle: 'none' }}>
        {steps().map((step, i) => (
          <Box
            component="li"
            key={step.title}
            px={14}
            py={12}
            bg="var(--mantine-color-body)"
            style={{ borderRadius: 12, border: '1px solid var(--app-tint-border)' }}
          >
            {/* The primary's text colour, which passes AA in dark too, as the fill doesn't */}
            <Text component="div" ff="monospace" fz={12} c="var(--mantine-color-anchor)" aria-hidden>
              {i + 1}
            </Text>
            <Text fz={14.5} fw={650} mt={4}>
              {step.title}
            </Text>
            <Text fz={13} lh={1.45} c="dimmed" mt={3}>
              {step.text}
            </Text>
          </Box>
        ))}
      </SimpleGrid>
    </Paper>
  );
}

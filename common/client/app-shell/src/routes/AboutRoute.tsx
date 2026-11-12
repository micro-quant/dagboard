// About the edition, at /about, which Learn more opens in place of its dialog. It reads from the
// product to where to go next: the logo and the edition's version, then what it is, where it runs,
// as its `learnMore` slot says, and who makes it, then cards to the docs, where the edition has
// them, and to the shell's own pages of keyboard shortcuts and third-party licences, and at its
// foot, under a rule, microQuant's legal documents for the edition, the host's pages where the
// edition's `sitePages` names them. It loads lazily, so the home stays light.
import { t } from '@microquant/model/core/i18n/locale';
import { Anchor, Divider, Group, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { createStyles } from '@mantine/emotion';
import { useDefaultAppearance } from '@microquant/ui-core/core/appearance/AppearanceProvider.tsx';
import MainLogo from '@microquant/ui-core/core/layouts/main-layout/header/MainLogo.tsx';
import { useShellSlots, type PageLink } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { Link } from '@tanstack/react-router';
import { useCardStyles } from '../home/cards.tsx';
import { docsLink, legalLink } from '../page-links.ts';
import { AppPage } from './AppPage.tsx';

/** The logo's height, in pixels: its own, since the page has no header to take it from. */
const LOGO_HEIGHT = 30;

const useStyles = createStyles(() => ({
  // The card's title is its link, whose area, stretched over the card, makes the whole card the
  // link while its name stays the title
  link: {
    color: 'var(--mantine-color-text)',
    fontWeight: 600,
    '&::after': { content: '""', position: 'absolute', inset: 0, borderRadius: 14 },
    '&:hover': { textDecoration: 'none' },
    '&:focus-visible': { outline: 'none' },
    '&:focus-visible::after': { outline: '2px solid var(--mantine-primary-color-filled)', outlineOffset: 2 },
  },
  icon: {
    flex: 'none',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 36,
    height: 36,
    borderRadius: 9,
  },
}));

interface NextPage {
  title: string;
  description: string;
  icon: string;
  link: PageLink;
}

/** A card to another page: its icon, its title, which is the link, and a line of what's there. */
function NextPageCard({ title, description, icon, link }: NextPage) {
  const { classes: card, cx } = useCardStyles();
  const { classes } = useStyles();
  return (
    // A row, over the card's block display: the icon beside the words, in a column or a row of cards
    <Group className={card.card} gap={12} wrap="nowrap" align="flex-start" p={14} style={{ display: 'flex' }}>
      <span className={cx(classes.icon, card.tinted)}>
        <CustomIconWrapper icon={icon} size="md" />
      </span>
      <Stack gap={2} miw={0}>
        <Anchor component={Link} {...link} className={classes.link} fz={15}>
          {title}
        </Anchor>
        <Text size="sm" c="dimmed">
          {description}
        </Text>
      </Stack>
    </Group>
  );
}

export default function AboutRoute() {
  const { branding } = useDefaultAppearance();
  const { version, learnMore, sitePages, docs } = useShellSlots();
  const legal = learnMore?.legal ?? [];
  const next: NextPage[] = [
    ...(docs === undefined
      ? []
      : [{ title: t('Docs'), description: t('How to build dagboards and bricks'), icon: 'tabler:book', link: docsLink(sitePages) }]),
    {
      title: t('Keyboard shortcuts'),
      description: t('The keys of the app and its editors'),
      icon: 'tabler:keyboard',
      link: { to: '/shortcuts' },
    },
    {
      title: t('Third-party licences'),
      description: t('The open-source software it ships'),
      icon: 'tabler:license',
      link: { to: '/licences' },
    },
  ];
  return (
    <AppPage id="about-title" title={t('About {edition}', { edition: branding.name })}>
      <Group gap={14} wrap="wrap" align="center">
        <MainLogo h={LOGO_HEIGHT} />
        {version && (
          <Text size="sm" c="dimmed" data-testid="about-version">
            {t('Version {version}', { version })}
          </Text>
        )}
      </Group>
      <Stack gap={12}>
        <Text fz={18} lh={1.55}>
          {t(
            '{edition} builds data apps from bricks. Input Bricks feed Python Logic Bricks, whose results show in Viz Bricks, and a dagboard wires them together and computes again as you change its inputs.',
            { edition: branding.name },
          )}
        </Text>
        {learnMore?.about !== undefined && <Text lh={1.6}>{learnMore.about}</Text>}
        <Text size="sm" c="dimmed">
          {t('{edition} is made by microQuant.', { edition: branding.name })}
        </Text>
      </Stack>
      <Stack component="section" gap={12} aria-labelledby="about-next" mt={8}>
        <Title order={2} id="about-next" fz={18}>
          {t('Learn more')}
        </Title>
        <SimpleGrid type="container" cols={{ base: 1, '560px': next.length }} spacing={12}>
          {next.map((page) => (
            <NextPageCard key={page.title} {...page} />
          ))}
        </SimpleGrid>
      </Stack>
      {legal.length > 0 && (
        <Stack gap={16} mt={16}>
          <Divider />
          <Group component="nav" aria-label={t('Legal')} gap={20} style={{ rowGap: 8 }}>
            {legal.map(({ path, title }) => (
              <Anchor key={path} component={Link} {...legalLink(sitePages, path)} fz={14} c="dimmed">
                {title}
              </Anchor>
            ))}
          </Group>
        </Stack>
      )}
    </AppPage>
  );
}

// Pro & Enterprise, at /pro, which Learn more opens with its Upcoming badge: the tiers to
// come beyond free, Individual, Pro and Enterprise in one row of equal cards, benefits first,
// then what every tier adds, and why dagboard.ai. Individual is coming
// soon, with no price, sign-up or payment. Pro and Enterprise are offered as the paid side's
// offers say (paid-slots.ts): by invitation, with Request an invite where the build offers sign-in
// and no marketplace link, or open, naming the clouds' marketplaces as coming,
// or linking each marketplace's listing that's live, from the paid side's marketplaces.
// Where the build offers subscribing, Individual is open instead, with Subscribe, to
// which Stripe Checkout sends the subscriber back. "Tell
// me when it's ready" opens the config's Discord, once it has one. The pictures are inline SVG in
// the theme's teal and amber, which move only when the system allows motion. The page loads
// lazily, so the home stays light.
import type { ReactNode } from 'react';
import { Anchor, Badge, Box, Button, Group, List, Paper, ScrollArea, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { createStyles, keyframes } from '@mantine/emotion';
import { useReducedMotion } from '@mantine/hooks';
import { Key } from '@microquant/app-shell/Key.tsx';
import { formatList, t } from '@microquant/model/core/i18n/locale';
import { UpcomingBadge } from '@microquant/app-shell/Upcoming.tsx';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { tNodes } from '@microquant/ui-kit/core/i18n/useT.ts';
import { usePageTitle } from '@microquant/ui-core/core/overlays/DocumentTitleSyncronizer.tsx';
import { Link } from '@tanstack/react-router';
import { PAID } from '#paid';
import { TierRequest } from '../account/TierRequest.tsx';
import { TierSubscribe } from '../account/TierSubscribe.tsx';
import { BILLING } from '../account/subscribe.ts';
import { APP_CONFIG, type AppConfig } from '../config.ts';
import { listedMarketplaces, offerOf, type Marketplace, type PaidSlots } from '../paid-slots.ts';

/** Each paid tier's offer, by its plan id. */
type Offers = PaidSlots['offers'];

/** A tier; the free app isn't one, since it's what the user is using. */
export interface Tier {
  id: 'individual' | 'pro' | 'enterprise';
  name: string;
  line: string;
  /** Where it runs, after "Runs". */
  where: string;
  /** What it brings, its first in bold when `lead`; Enterprise's beyond Pro's. */
  items: string[];
  lead?: boolean;
  plus?: string;
  /** Whether it's to be sold through Google Cloud Marketplace and AWS Marketplace. */
  marketplaces?: boolean;
}

/** The tiers, in the chosen language; their names stay as they are. */
export const tiers = (): Tier[] => [
  {
    id: 'individual',
    name: 'Individual',
    line: t('dagboard.ai for you, everywhere you sign in.'),
    where: t('in your browser, with storage and sign-in'),
    items: [t('Your work kept beyond the browser, wherever you sign in'), t('Your dagboards and bricks in GitHub or GitLab')],
  },
  {
    id: 'pro',
    name: 'Pro',
    line: t('dagboard.ai for your team, hosted for you.'),
    where: t('hosted, as a service'),
    items: [
      t('Share a dagboard without sharing its code'),
      t('Read-only dagboards'),
      t('User entitlements and roles'),
      t("Reliable, scalable services and workers, to your plan's level"),
    ],
    lead: true,
    marketplaces: true,
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    line: t("Your org's data apps, on your terms."),
    where: t('hosted, on premise, or both'),
    plus: t('Everything in Pro, plus:'),
    items: [
      t('Streaming sessions, sub-orgs and scheduled batch jobs'),
      t('Private network (VPC, VPN or IAP) and your own sign-in (AD, LDAP, Okta…)'),
      t('Custom Python environments and machines sized to your needs'),
      t('Your logs in your own tools, disaster recovery and multi-region'),
      t('Extended admin, authorization and monitoring'),
    ],
    marketplaces: true,
  },
];

/** The page's name, the tiers' names, which stay as they are in every language. */
const PAGE_NAME = 'Pro & Enterprise';

export default function ProRoute() {
  // The tab says the page's name
  usePageTitle(PAGE_NAME);
  return <ProPage />;
}

/** Which of Pro and Enterprise start by invitation in `offers`: both, one, or none. */
function byInvitation(offers: Offers): 'both' | 'pro' | 'enterprise' | 'none' {
  const [pro, enterprise] = (['pro', 'enterprise'] as const).map((tier) => offerOf(tier, offers) === 'invite');
  return pro && enterprise ? 'both' : pro ? 'pro' : enterprise ? 'enterprise' : 'none';
}

function ProPage({ config = APP_CONFIG, offers = PAID.offers }: { config?: AppConfig; offers?: Offers }) {
  const tellMe = config.discordUrl;
  const invited = byInvitation(offers);
  return (
    <ScrollArea h="100%" w="100%" scrollbars="y">
      <Box maw={1048} mx="auto" px={24} pt={{ base: 24, sm: 48 }} pb={56}>
        <Stack gap={64}>
          <Hero tellMe={tellMe} />
          <TiersSection offers={offers} invited={invited} />
          <EveryTierSection />
          <WhySection />
          <StartSection tellMe={tellMe} invited={invited} />
        </Stack>
      </Box>
    </ScrollArea>
  );
}

/** Which of Pro and Enterprise start by invitation, as `byInvitation` says. */
type Invited = ReturnType<typeof byInvitation>;

/**
 * The page's title, what it's about, and the buttons to the tiers and to Discord. The tiers' button
 * scrolls to them smoothly, or at once where the system asks for reduced motion, as the browser
 * animates a smooth scroll either way.
 */
function Hero({ tellMe }: { tellMe: string | undefined }) {
  const reducedMotion = useReducedMotion();
  const compare = () =>
    document.getElementById('pro-tiers')?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
  return (
    <SimpleGrid component="section" aria-labelledby="pro-title" cols={{ base: 1, md: 2 }} spacing={40} verticalSpacing={32} style={{ alignItems: 'center' }}>
      <Stack gap={14} align="flex-start">
        <Group gap={8}>
          {/* The primary's text colour, which passes AA in dark too, as the fill doesn't */}
          <Text fw={600} c="var(--mantine-color-anchor)">
            {PAGE_NAME}
          </Text>
          <UpcomingBadge />
        </Group>
        <Title order={1} id="pro-title" fz="clamp(32px, 4vw, 46px)" lh={1.05} lts="-0.035em">
          {tNodes('{intelligible} AI Data Apps', { intelligible: <Key weight="inherit">{t('Intelligible')}</Key> })}
        </Title>
        <Text fz={17} c="dimmed">
          {t(
            "You're using dagboard.ai free, in your browser. Pro and Enterprise bring it to your team and your company: hosted for you, shared with the people who need it, and run on your terms.",
          )}
        </Text>
        <Group gap={10} mt={6}>
          <Button onClick={compare}>{t('Compare the tiers')}</Button>
          {tellMe !== undefined && <TellMe href={tellMe} />}
        </Group>
      </Stack>
      <HeroPicture />
    </SimpleGrid>
  );
}

/** What the tiers' section says first: which tiers are open, which start by invitation, and which are coming. */
function tiersIntro(invited: Invited): string {
  if (invited !== 'none') {
    return t(
      'dagboard.ai is free in your browser, with no sign-up. {individual, select, open {Individual is open now} other {Individual is on its way}}, and {invited, select, both {Pro and Enterprise start} pro {Pro starts} other {Enterprise starts}} by invitation: there are no prices yet.',
      { individual: BILLING === null ? 'coming' : 'open', invited },
    );
  }
  return BILLING === null
    ? t('dagboard.ai is free in your browser, with no sign-up. These tiers are on their way: there are no prices or sign-up yet.')
    : t('dagboard.ai is free in your browser, with no sign-up. Individual is open now, and Pro and Enterprise are on their way.');
}

/** The tiers, as one row of equal cards, which the hero's Compare the tiers scrolls to. */
function TiersSection({ offers, invited }: { offers: Offers; invited: Invited }) {
  return (
    <Stack component="section" id="pro-tiers" aria-labelledby="pro-tiers-title" gap={16}>
      <Stack gap={4}>
        <Title order={2} id="pro-tiers-title" fz={24} fw={650} lts="-0.01em">
          {t('Three ways to use dagboard.ai, beyond free')}
        </Title>
        <Text c="dimmed">{tiersIntro(invited)}</Text>
      </Stack>
      {/* One row of equal cards, which stretch to the row's height */}
      <SimpleGrid cols={{ base: 1, md: 3 }} spacing={16}>
        {tiers().map((tier) => (
          <TierCard key={tier.id} tier={tier} offers={offers} />
        ))}
      </SimpleGrid>
    </Stack>
  );
}

/** What every tier adds: the AI and the marketplace. */
function EveryTierSection() {
  return (
    <Stack component="section" aria-labelledby="pro-add-ons-title" gap={16}>
      <Title order={2} id="pro-add-ons-title" fz={24} fw={650} lts="-0.01em">
        {t('In every tier')}
      </Title>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing={32} verticalSpacing={20}>
        <Feature title={t('AI, your way')}>
          {t("Bring your own AI key, or your AI app through MCP. Or, once it's ready, let us manage the AI for you, with an optional subscription.")}{' '}
          <UpcomingBadge label={t('Coming soon')} />
        </Feature>
        <Feature title={t('The marketplace')} badge>
          {t('Dagboards, bricks and widgets that others made, free or paid, for your own apps.')}
        </Feature>
      </SimpleGrid>
    </Stack>
  );
}

/** Why dagboard.ai: each benefit with its picture. */
function WhySection() {
  return (
    <Stack component="section" aria-labelledby="pro-why-title" gap={20}>
      <Title order={2} id="pro-why-title" fz={24} fw={650} lts="-0.01em">
        {t('Why dagboard.ai')}
      </Title>
      <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing={32} verticalSpacing={32}>
        {benefits().map(({ title, text, picture }) => (
          <Stack key={title} gap={6}>
            <Picture viewBox="0 0 160 80" small>
              {picture}
            </Picture>
            <Title order={3} fz={17} fw={650} mt={6}>
              {title}
            </Title>
            <Text fz={14.5} c="dimmed">
              {text}
            </Text>
          </Stack>
        ))}
      </SimpleGrid>
    </Stack>
  );
}

/** The page's last call: start building in the free app now. */
function StartSection({ tellMe, invited }: { tellMe: string | undefined; invited: Invited }) {
  return (
    <Stack component="section" aria-labelledby="pro-start-title" gap={12} align="center" ta="center">
      <Title order={2} id="pro-start-title" fz={24} fw={650} lts="-0.01em">
        {t('Start building today')}
      </Title>
      <Text c="dimmed" maw={560}>
        {t(
          'dagboard.ai is yours now, free in your browser, with no sign-up. {invited, select, none {Pro and Enterprise are on their way.} both {Pro and Enterprise start by invitation.} pro {Pro starts by invitation.} other {Enterprise starts by invitation.}}',
          { invited },
        )}
      </Text>
      <Group gap={10} justify="center" mt={6}>
        <Button component={Link} to="/">
          {t('Start building')}
        </Button>
        {tellMe !== undefined && <TellMe href={tellMe} />}
      </Group>
    </Stack>
  );
}

function TierCard({ tier, offers }: { tier: Tier; offers: Offers }) {
  const { classes, cx } = useStyles();
  const lead = tier.lead ? tier.items[0] : undefined;
  const rest = tier.lead ? tier.items.slice(1) : tier.items;
  // Individual is the SU Subscription, which the build may offer now
  const open = tier.id === 'individual' && BILLING !== null;
  // Pro and Enterprise start by invitation, with no marketplace link while they do
  const invite = tier.id !== 'individual' && offerOf(tier.id, offers) === 'invite';
  return (
    <Paper
      component="article"
      data-tier={tier.id}
      aria-labelledby={`pro-tier-${tier.id}`}
      className={cx(classes.tier, tier.id === 'pro' && classes.featured)}
    >
      <Stack gap={10} h="100%">
        <Box>
          {open ? (
            <Badge component="span" size="xs" radius="xl" fw={500} variant="light" color="teal">
              {t('Open now')}
            </Badge>
          ) : invite ? (
            <Badge component="span" size="xs" radius="xl" fw={500} variant="light" color="gray">
              {t('By invitation')}
            </Badge>
          ) : (
            <UpcomingBadge label={t('Coming soon')} />
          )}
        </Box>
        <Title order={3} id={`pro-tier-${tier.id}`} fz={20} fw={650}>
          {tier.name}
        </Title>
        <Text fw={600}>{tier.line}</Text>
        <Text fz={13.5} c="dimmed">
          <Text span inherit fw={600}>
            {t('Runs')}
          </Text>{' '}
          {tier.where}
        </Text>
        {tier.plus !== undefined && (
          <Text fz={14} c="dimmed">
            {tier.plus}
          </Text>
        )}
        <List
          spacing={6}
          fz={14.5}
          // Each tick beside its item's first line
          styles={{ itemWrapper: { alignItems: 'flex-start' }, itemIcon: { marginTop: 3 } }}
          icon={<CustomIconWrapper icon="tabler:check" size="sm" color="var(--mantine-primary-color-filled)" />}
        >
          {lead !== undefined && <List.Item fw={650}>{lead}</List.Item>}
          {rest.map((item) => (
            <List.Item key={item}>{item}</List.Item>
          ))}
        </List>
        {open && (
          <Box className={classes.buy} data-subscribe>
            <TierSubscribe />
          </Box>
        )}
        {invite && tier.id !== 'individual' && (
          <Box className={classes.buy} data-request>
            <TierRequest tier={tier.id} />
          </Box>
        )}
        {tier.marketplaces && !invite && <TierMarketplaces className={classes.buy} />}
      </Stack>
    </Paper>
  );
}

/**
 * Where Pro and Enterprise are sold: a link to each cloud marketplace's listing that's live, in the
 * paid side's marketplaces, or Google Cloud Marketplace and AWS Marketplace as coming while none
 * is. The app sells nothing itself.
 */
export function TierMarketplaces({ className, marketplaces = PAID.marketplaces }: { className?: string; marketplaces?: readonly Marketplace[] }) {
  const listed = listedMarketplaces(marketplaces);
  if (listed.length === 0) {
    return (
      <Group gap={6} className={className} data-marketplaces>
        <Text fz={13} c="dimmed">
          {t('Through {marketplaces}', { marketplaces: formatList(['Google Cloud Marketplace', 'AWS Marketplace']) })}
        </Text>
        <UpcomingBadge label={t('Coming')} />
      </Group>
    );
  }
  return (
    <Group gap={6} className={className} data-marketplaces>
      <Text fz={13} c="dimmed">
        {tNodes('Through {marketplaces}', { marketplaces: <>{linkList(listed)}</> })}
      </Text>
    </Group>
  );
}

/** The marketplaces' links, as a list in the chosen language. */
function linkList(listed: Marketplace[]): ReactNode[] {
  return formatList(listed.map((_, i) => `\uE001${i}\uE001`))
    .split(/\uE001(\d+)\uE001/)
    .map((part, i) => {
      if (i % 2 === 0) return part;
      const marketplace = listed[Number(part)]!;
      return (
        <Anchor key={marketplace.id} href={marketplace.url!} target="_blank" rel="noopener noreferrer" inherit>
          {marketplace.title}
        </Anchor>
      );
    });
}

function Feature({ title, badge = false, children }: { title: string; badge?: boolean; children: ReactNode }) {
  return (
    <Stack gap={4}>
      <Group gap={8}>
        <Title order={3} fz={17} fw={650}>
          {title}
        </Title>
        {badge && <UpcomingBadge label={t('Coming soon')} />}
      </Group>
      <Text fz={14.5} c="dimmed">
        {children}
      </Text>
    </Stack>
  );
}

function TellMe({ href }: { href: string }) {
  return (
    <Button
      component="a"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      variant="default"
      leftSection={<CustomIconWrapper icon="tabler:brand-discord" size="sm" />}
    >
      {t("Tell me when it's ready")}
    </Button>
  );
}

/**
 * Why dagboard.ai, each with its picture, drawn as the hero is: bricks with their code, apps as
 * windows with a chart, and wires between them, in the primary's colour where something happens
 * and in amber for the one the point is about.
 */
const benefits = (): { title: string; text: string; picture: ReactNode }[] => [
  {
    title: t('Apps from reusable bricks'),
    text: t('Each brick does one thing, in Python or R you can read. Build it once, and use it in every app that needs it.'),
    // One brick, wired into two apps
    picture: (
      <>
        <path className="arc lit flow" d="M50 40C74 40 72 21 96 21M50 40C74 40 72 59 96 59" />
        <g className="brick warm pulse">
          <rect x="6" y="29" width="44" height="22" rx="6" />
          <path className="code" d="M14 37h24M14 44h14" />
        </g>
        <rect className="frame" x="96" y="4" width="60" height="34" rx="6" />
        <path className="bar" d="M96 13h60" />
        <path className="line" d="M104 30l9-7 8 3 9-8 10 5" />
        <rect className="frame" x="96" y="42" width="60" height="34" rx="6" />
        <path className="bar" d="M96 51h60" />
        <path className="bars" d="M108 69v-6M117 69v-10M126 69v-4M135 69v-8M144 69v-12" />
      </>
    ),
  },
  {
    title: t('Far fewer AI tokens'),
    text: t(
      "The AI writes only the bricks that are missing, one at a time, in a small context. There's no boilerplate, frontend or backend for it to write, and reusing a brick takes no tokens.",
    ),
    // An app's bricks, all reused but one, which the AI, its sparkle beside it, writes line by line
    picture: (
      <>
        <path className="arc" d="M44 17C54 17 50 40 60 40M44 63C54 63 50 40 60 40M100 40H116" />
        <g className="brick">
          <rect x="4" y="6" width="40" height="22" rx="6" />
          <path className="code" d="M12 14h22M12 21h14" />
        </g>
        <g className="brick">
          <rect x="4" y="52" width="40" height="22" rx="6" />
          <path className="code" d="M12 60h18M12 67h22" />
        </g>
        <g className="brick warm new">
          <rect x="60" y="29" width="40" height="22" rx="6" />
          <path className="code grow" d="M68 37h22" />
          <path className="code grow two" d="M68 44h14" />
        </g>
        <g className="brick">
          <rect x="116" y="29" width="40" height="22" rx="6" />
          <path className="code" d="M124 37h20M124 44h12" />
        </g>
        <path className="spark pulse" d="M104 12Q104 21 113 21Q104 21 104 30Q104 21 95 21Q104 21 104 12Z" />
      </>
    ),
  },
  {
    title: t('Oversight and compliance'),
    text: t(
      'Every brick is code you can read, and every result traces back to the bricks that made it, so you can review what an app does before you rely on it.',
    ),
    // A brick's code, open to read, and the check of its review
    picture: (
      <>
        <rect className="frame" x="22" y="6" width="84" height="68" rx="8" />
        <path className="bar" d="M22 18h84" />
        <path className="code" d="M32 30h30M40 40h44M40 50h30M32 60h40" />
        <circle className="badge" cx="114" cy="56" r="17" />
        <path className="check draw" d="M106 56l5.5 5.5 11-12" />
      </>
    ),
  },
  {
    title: t('Runtime transparency'),
    text: t('See what ran, what ran again and why. Change an input, and only what depends on it runs again.'),
    // Two sliders: the one that changed, its knob moved, lights the bricks that depend on it, and
    // the brick that depends only on the other stays as it was
    picture: (
      <>
        <path className="arc" d="M40 62H52M92 62C104 62 100 40 112 40" />
        <path className="arc lit flow" d="M40 18H52M92 18C104 18 100 40 112 40" />
        <rect className="frame" x="4" y="8" width="36" height="20" rx="5" />
        <path className="bar" d="M11 18h22" />
        <circle className="knob warm slide" cx="27" cy="18" r="4.5" />
        <rect className="frame" x="4" y="52" width="36" height="20" rx="5" />
        <path className="bar" d="M11 62h22" />
        <circle className="knob" cx="17" cy="62" r="4.5" />
        <g className="brick">
          <rect x="52" y="7" width="40" height="22" rx="6" />
          <path className="code" d="M60 15h22M60 22h14" />
        </g>
        <g className="brick idle">
          <rect x="52" y="51" width="40" height="22" rx="6" />
          <path className="code" d="M60 59h18M60 66h22" />
        </g>
        <g className="brick">
          <rect x="112" y="29" width="44" height="22" rx="6" />
          <path className="code" d="M120 37h24M120 44h14" />
        </g>
      </>
    ),
  },
  {
    title: t('Built to last'),
    text: t('Extend an app with a new brick rather than a rewrite, and keep each brick up to date on its own.'),
    // An app's bricks in a row, a new one wired in under them, and one brick updated on its own
    picture: (
      <>
        <path className="arc" d="M44 25H60M100 25H116" />
        <path className="arc lit" d="M80 36V63H88" />
        <g className="brick">
          <rect x="4" y="14" width="40" height="22" rx="6" />
          <path className="code" d="M12 22h22M12 29h14" />
        </g>
        <g className="brick">
          <rect x="60" y="14" width="40" height="22" rx="6" />
          <path className="code" d="M68 22h18M68 29h22" />
        </g>
        <g className="brick">
          <rect x="116" y="14" width="40" height="22" rx="6" />
          <path className="code" d="M124 22h20M124 29h12" />
        </g>
        <g className="brick warm slide">
          <rect x="88" y="52" width="40" height="22" rx="6" />
          <path className="code" d="M96 60h22M96 67h14" />
        </g>
        <g className="pulse">
          <circle className="badge" cx="150" cy="12" r="8" />
          <path className="glyph small" d="M150 16V8M146.5 11.5L150 8l3.5 3.5" />
        </g>
      </>
    ),
  },
  {
    title: t('From one app to a portfolio'),
    text: t('Run many apps on shared bricks, and modernize what you already have: spreadsheets, notebooks and old Python become apps.'),
    // A spreadsheet and a notebook become apps, in a stack of them
    picture: (
      <>
        <rect className="frame" x="4" y="4" width="40" height="32" rx="5" />
        <path className="bar" d="M4 15h40M4 26h40M18 4v32" />
        <rect className="frame" x="4" y="44" width="40" height="32" rx="5" />
        <path className="code" d="M12 53h20M16 60h20M12 67h14" />
        <path className="arc lit flow" d="M44 20C58 20 56 40 70 40M44 60C58 60 56 40 70 40" />
        <path className="arrow" d="M68 35l6 5-6 5" />
        <g className="rise">
          <rect className="frame" x="84" y="4" width="52" height="38" rx="6" />
          <path className="bar" d="M84 13h52" />
        </g>
        <g className="rise two">
          <rect className="frame" x="94" y="18" width="52" height="38" rx="6" />
          <path className="bar" d="M94 27h52" />
        </g>
        <g className="rise three">
          <rect className="frame" x="104" y="32" width="52" height="44" rx="6" />
          <path className="bar" d="M104 41h52" />
          <path className="line" d="M112 66l9-8 8 4 9-10 10 5" />
        </g>
      </>
    ),
  },
];

/**
 * What Pro and Enterprise are for: a company that runs dagboard.ai inside its own walls. Its edge,
 * with a building on it and a lock, holds its data, a database, another and a server, its teams'
 * bricks, which the data feeds, the dagboard they feed, and its people, and nothing crosses it. The
 * page's one picture that says something its text doesn't, so it's the one with a label.
 */
function HeroPicture() {
  return (
    <Picture
      viewBox="0 0 480 300"
      label={t("Inside a company: its own data, its teams' bricks and dagboards, and its people, with nothing leaving it.")}
    >
      <rect className="wall" x="10" y="24" width="460" height="262" rx="22" />
      <path className="arc flow" d="M92 82C130 82 132 90 170 90" />
      <path className="arc flow" d="M92 162H170" />
      <path className="arc flow" d="M92 232C130 232 132 230 170 230" />
      <path className="arc flow" d="M258 90C288 90 288 150 316 150" />
      <path className="arc flow" d="M258 160H316" />
      <path className="arc flow" d="M258 230C288 230 288 170 316 170" />
      <g className="db rise">
        <path d="M36 66v28c0 4.4 12.5 8 28 8s28-3.6 28-8V66" />
        <ellipse cx="64" cy="66" rx="28" ry="8" />
        <path className="seam" d="M36 80c0 4.4 12.5 8 28 8s28-3.6 28-8" />
      </g>
      <g className="db warm rise two">
        <path d="M36 146v28c0 4.4 12.5 8 28 8s28-3.6 28-8v-28" />
        <ellipse cx="64" cy="146" rx="28" ry="8" />
        <path className="seam" d="M36 160c0 4.4 12.5 8 28 8s28-3.6 28-8" />
      </g>
      <g className="db rise three">
        <rect x="36" y="208" width="56" height="48" rx="8" />
        <path className="code" d="M48 224h32M48 240h20" />
      </g>
      <g className="brick rise two">
        <rect x="170" y="70" width="88" height="40" rx="10" />
        <path className="code" d="M184 85h40M184 96h26" />
      </g>
      <g className="brick warm rise three">
        <rect x="170" y="140" width="88" height="40" rx="10" />
        <path className="code" d="M184 155h30M184 166h44" />
      </g>
      <g className="brick rise four">
        <rect x="170" y="210" width="88" height="40" rx="10" />
        <path className="code" d="M184 225h44M184 236h22" />
      </g>
      <rect className="frame" x="316" y="64" width="132" height="146" rx="12" />
      <path className="bar" d="M316 86h132" />
      <path className="line draw" d="M330 180l20-18 18 8 22-30 18 10 22-26" />
      <path className="axis" d="M330 196h104" />
      <circle className="person" cx="360" cy="248" r="13" />
      <circle className="person warm" cx="382" cy="248" r="13" />
      <circle className="person" cx="404" cy="248" r="13" />
      {/* On the edge: the company, a building, and its lock, which keeps everything inside */}
      <rect className="tab" x="30" y="10" width="34" height="28" rx="8" />
      <path className="glyph" d="M36 33h22M38 33V21h8v12M46 33V15h10v18M41 25h2M50 20h2M50 25h2M50 29h2" />
      <g className="pulse">
        <circle className="badge" cx="444" cy="24" r="15" />
        <path className="glyph" d="M439 22v-3a5 5 0 0 1 10 0v3" />
        <rect className="glyph-fill" x="436" y="22" width="16" height="11" rx="2.5" />
      </g>
    </Picture>
  );
}

/**
 * A picture, whose parts take the theme's colours by their classes: an image named by `label`
 * where it says something of its own, and hidden from screen readers where the text beside it says
 * it already.
 */
function Picture({ viewBox, small = false, label, children }: { viewBox: string; small?: boolean; label?: string; children: ReactNode }) {
  const { classes, cx } = useStyles();
  const named = label === undefined ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label };
  return (
    <svg className={cx(classes.picture, small && classes.small)} viewBox={viewBox} {...named} data-picture>
      {children}
    </svg>
  );
}

const flow = keyframes({ to: { strokeDashoffset: -28 } });
const rise = keyframes({ from: { opacity: 0, transform: 'translateY(12px)' } });
const draw = keyframes({ from: { strokeDashoffset: 200 }, to: { strokeDashoffset: 0 } });
const pulse = keyframes({ '50%': { transform: 'scale(1.12)' } });
const grow = keyframes({ from: { transform: 'scaleX(0)' } });
const slide = keyframes({ from: { transform: 'translateX(-10px)', opacity: 0.4 } });

/** The pictures' colours, as variables, and their dark counterparts. */
const LIGHT = {
  '--pro-line': '#DCE4E6',
  '--pro-surface': '#F4F7F7',
  '--pro-muted': '#6B7D84',
  '--pro-warm': '#D9822B',
};
const DARK: typeof LIGHT = {
  '--pro-line': 'var(--mantine-color-dark-4)',
  '--pro-surface': 'var(--mantine-color-dark-6)',
  '--pro-muted': 'var(--mantine-color-dark-2)',
  '--pro-warm': '#E5A04A',
};

const teal = 'var(--mantine-primary-color-filled)';
const tint = 'var(--mantine-primary-color-light)';

const useStyles = createStyles((_theme, _params, u) => ({
  tier: {
    display: 'flex',
    flexDirection: 'column',
    padding: 22,
    borderRadius: 14,
    border: '1px solid var(--app-control-border)',
  },
  featured: { borderColor: teal, boxShadow: `0 0 0 1px ${teal}` },
  buy: { marginTop: 'auto', paddingTop: 10, borderTop: '1px solid var(--app-control-border)' },
  picture: {
    display: 'block',
    width: '100%',
    maxWidth: 480,
    height: 'auto',
    justifySelf: 'center',
    [u.light]: LIGHT,
    [u.dark]: DARK,
    '& path, & rect, & circle': { strokeLinecap: 'round', strokeLinejoin: 'round' },
    '& .arc, & .axis': { fill: 'none', stroke: 'var(--pro-line)', strokeWidth: 2.5 },
    '& .arc.lit, & .arrow': { fill: 'none', stroke: teal, strokeWidth: 2.5 },
    '& .brick rect': { fill: tint, stroke: teal, strokeWidth: 2 },
    '& .brick.warm rect': { fill: 'var(--app-amber-light)', stroke: 'var(--pro-warm)' },
    // A brick the AI is writing, and one that doesn't run again
    '& .brick.new rect': { strokeDasharray: '4 3' },
    '& .brick.idle rect': { fill: 'var(--pro-surface)', stroke: 'var(--pro-line)' },
    '& .code': { fill: 'none', stroke: 'var(--pro-muted)', strokeWidth: 3, opacity: 0.55 },
    '& .frame': { fill: 'var(--pro-surface)', stroke: 'var(--pro-line)', strokeWidth: 2 },
    '& .bar': { stroke: 'var(--pro-line)', strokeWidth: 2 },
    '& .line': { fill: 'none', stroke: teal, strokeWidth: 3 },
    '& .person': { fill: teal, stroke: 'var(--mantine-color-body)', strokeWidth: 3 },
    '& .person.warm': { fill: 'var(--pro-warm)' },
    '& .bars': { fill: 'none', stroke: teal, strokeWidth: 5, strokeLinecap: 'butt' },
    '& .spark': { fill: 'var(--pro-warm)' },
    '& .knob': { fill: 'var(--pro-muted)', stroke: 'var(--mantine-color-body)', strokeWidth: 2 },
    '& .knob.warm': { fill: 'var(--pro-warm)' },
    '& .badge': { fill: teal },
    '& .check': { fill: 'none', stroke: 'var(--mantine-color-body)', strokeWidth: 3.5 },
    // The company's edge, in the primary's colour around its own faint tint, and what's on it
    '& .wall': { fill: tint, fillOpacity: 0.35, stroke: teal, strokeWidth: 2.5 },
    '& .tab': { fill: teal },
    '& .glyph': { fill: 'none', stroke: 'var(--mantine-color-body)', strokeWidth: 2.5 },
    '& .glyph-fill': { fill: 'var(--mantine-color-body)' },
    '& .glyph.small': { strokeWidth: 2 },
    // Its data: databases and a server, drawn as the bricks are
    '& .db path, & .db ellipse, & .db rect': { fill: tint, stroke: teal, strokeWidth: 2 },
    '& .db.warm path, & .db.warm ellipse': { fill: 'var(--app-amber-light)', stroke: 'var(--pro-warm)' },
    '& .db .seam': { fill: 'none' },
    '& .db .code': { fill: 'none', stroke: 'var(--pro-muted)', strokeWidth: 3 },
    // Only for a system that allows motion. What loops stops within 5 s, at its resting look, as
    // motion that starts by itself beside the page's text must end then or offer a pause: the
    // wires flow three times (two dash periods each, so they end as they began), what pulses
    // pulses twice, and the rest plays once
    '@media (prefers-reduced-motion: no-preference)': {
      '& .flow': { strokeDasharray: '6 8', animation: `${flow} 1.6s linear 3` },
      '& .rise': { animation: `${rise} 0.7s ease-out both` },
      '& .rise.two': { animationDelay: '0.1s' },
      '& .rise.three': { animationDelay: '0.2s' },
      '& .rise.four': { animationDelay: '0.35s' },
      '& .rise.five': { animationDelay: '0.45s' },
      '& .draw': { strokeDasharray: 200, animation: `${draw} 1.4s 0.6s ease-out both` },
      '& .pulse': { transformBox: 'fill-box', transformOrigin: 'center', animation: `${pulse} 2.4s ease-in-out 2` },
      '& .grow': { transformBox: 'fill-box', transformOrigin: 'left center', animation: `${grow} 1.2s ease-out both` },
      '& .grow.two': { animationDelay: '0.9s' },
      '& .slide': { animation: `${slide} 2.8s ease-in-out` },
    },
  },
  small: { width: 160, height: 80 },
}));

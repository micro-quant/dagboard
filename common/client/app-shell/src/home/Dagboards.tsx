// The home's dagboards once the workspace has one: All dagboards, with their count, a sort and a
// Cards or List view, or Recent dagboards, from the sidebar's record of what was opened, when
// Settings → Home says so.
//
// All dagboards groups them by source, under each source's title, once they're in more than one:
// the workspace's and those of the sources the user added. Export and import stay in Settings'
// Your data.
//
// Each card and row links its dagboard, with its title, which shows in full on hover where it's
// cut, a line of when it was updated and how many bricks it has, its favourite star, and its menu,
// whose Delete deletes it once the user confirms, as the dagboard's own menu does.
//
// The cards are picture cards (cards.tsx): the picture a save after a compute kept (previews.ts),
// or the dagboard's icon on a tinted tile. The star shows on a favourite, and on the others while
// the pointer or the focus is on them, as the menu's button does, and while its menu is open. A
// row of the List view shows both all the time.
import { useMemo, type ReactNode } from 'react';
import { ActionIcon, Alert, Anchor, Box, Button, Group, Menu, NativeSelect, Paper, rem, Skeleton, Stack, Text, Title, Tooltip, UnstyledButton } from '@mantine/core';
import { openContextModal } from '@mantine/modals';
import { createStyles } from '@mantine/emotion';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import { PSEUDO_LOCALE, dateTimeFormat, formatDate, localeChoice, localeTimeZone, t } from '@microquant/model/core/i18n/locale';
import type { DashboardSearchData } from '@microquant/model/dashboards/types/DashboardSearchData';
import { useBackend } from '@microquant/ui-core/core/backend/BackendProvider.tsx';
import { groupBySource, sourceOfBucket, useWorkspaceSources } from '@microquant/ui-core/core/sources/workspace-sources.ts';
import { useKeptFailure } from '@microquant/ui-core/core/hooks/useKeptFailure.ts';
import { useRetryFocus } from '@microquant/ui-core/core/sources/settings/ListFailure.tsx';
import { listingOrg } from '@microquant/ui-core/core/tenant/scope.ts';
import { useScope } from '@microquant/ui-core/core/tenant/TenantProvider.tsx';
import { favoriteDashboardKey, useUserSettings, useUserSettingsMutations } from '@microquant/ui-core/core/user-settings/index.ts';
import { sortDBMDByField } from '@microquant/ui-core/dashboards/dashboards-page/components/data-list-processing/utils/DBMD-list-processing-utils.ts';
import useAllDashboardSearchMetadata from '@microquant/ui-core/dashboards/hooks/useAllDashboardSearchMetadata.ts';
import { dashboardQueryOptions } from '@microquant/ui-core/dashboards/hooks/useDashboard.ts';
import useDashboardDeleter from '@microquant/ui-core/dashboards/hooks/useDashboardDeleter.ts';
import { FavoriteStar } from '@microquant/ui-core/dashboards/toolbar/FavoriteStar.tsx';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { DELETE_ICON } from '@microquant/ui-kit/core/utils/constants.ts';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { dagboardKey, useRecent } from '../sidebar/recent.ts';
import { CardLine, CardTile, CardTitle, DAGBOARD_ICON, useCardStyles } from './cards.tsx';
import { dagboardPreviewQueryOptions, svgSource } from './previews.ts';
import { saveHomeSettings, useHomeSettings, type DagboardSort, type DagboardView } from './settings.ts';

const CARDS_ICON = 'tabler:layout-grid';
const LIST_ICON = 'tabler:list';
const MENU_ICON = 'tabler:dots';
// While the settings load, so the sort keeps its order
const NO_FAVOURITES: string[] = [];

/** The cards' grid: as many 210 px columns as fit, 14 px apart. */
const GRID = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 14 } as const;
/** Where a card's star and menu sit: at the end of its title, under the 104 px tile. */
const STAR_TOP = 8 + 104 + 10 - 1;
/** The room the title leaves at its end for the star and the menu's button, 22 px each. */
const TITLE_END = 54;

const useStyles = createStyles((_theme, _params, u) => ({
  // The view's switch: two buttons joined in one border
  views: {
    display: 'inline-flex',
    border: '1px solid var(--app-control-border)',
    borderRadius: 9,
    overflow: 'hidden',
  },
  view: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 36,
    height: 36,
    [u.light]: { color: '#6B7D84', '&[aria-pressed="true"]': { backgroundColor: '#EEF2F3' } },
    [u.dark]: { color: 'var(--mantine-color-dark-2)', '&[aria-pressed="true"]': { backgroundColor: 'var(--mantine-color-dark-5)' } },
    '&[aria-pressed="true"]': { color: 'var(--mantine-color-text)' },
  },
  // A card's star, shown on a favourite, and on the others with the pointer or the focus on the card
  // and its menu's button, which shows while its menu is open too, as the focus is then in the menu
  dagboard: {
    '& [data-star]:not([data-favorite]), & [data-dagboard-menu]:not([aria-expanded="true"])': { opacity: 0 },
    '&:hover [data-star], &:focus-within [data-star], &:hover [data-dagboard-menu], &:focus-within [data-dagboard-menu]': { opacity: 1 },
    '@media (hover: none)': { '& [data-star]:not([data-favorite]), & [data-dagboard-menu]': { opacity: 1 } },
  },
  sort: { height: rem(36), minHeight: rem(36), borderRadius: 9, borderColor: 'var(--app-control-border)', fontSize: rem(13.5) },
}));

const sorts = (): { value: DagboardSort; label: string }[] => [
  { value: 'last-updated', label: t('Last updated') },
  { value: 'name', label: t('Name') },
  { value: 'favourite', label: t('Favorite') },
];

/** The dagboards in the sort's order: the latest first, by name, or the favourites first, then by name. */
function sortDagboards(dagboards: DashboardSearchData[], sort: DagboardSort, favourites: string[]): DashboardSearchData[] {
  switch (sort) {
    case 'name':
      return sortDBMDByField(dagboards, ['name'], 'asc', favourites);
    case 'favourite':
      return sortDBMDByField(dagboards, ['favorite', 'name'], 'asc', favourites);
    case 'last-updated':
      return sortDBMDByField(dagboards, ['last-updated'], 'desc', favourites);
  }
}

/** The dagboards of the record that the workspace still has, opened last first. */
function recentDagboards(dagboards: DashboardSearchData[], recent: readonly string[]): DashboardSearchData[] {
  const byKey = new Map(dagboards.map((it) => [dagboardKey(it.bucket, it.dashboardId), it]));
  return recent.flatMap((key) => byKey.get(key) ?? []);
}

/** `date`'s calendar day in the chosen time zone, as a count of days, so two of them subtract. */
function dayNumber(date: Date): number {
  // In English, for its Latin digits
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: localeTimeZone(), year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((it) => it.type === type)?.value);
  return Date.UTC(part('year'), part('month') - 1, part('day')) / 86_400_000;
}

/**
 * When a dagboard was last updated, as the cards say it: "5 minutes ago", "3 hours ago", then the
 * calendar days in the chosen time zone, "yesterday" being the day before today's date, and
 * after a week its date.
 */
export function updatedWhen(lastUpdated: string, now = new Date()): string | undefined {
  const at = new Date(lastUpdated);
  if (lastUpdated === '' || Number.isNaN(at.getTime())) {
    return undefined;
  }
  const minutes = Math.round((now.getTime() - at.getTime()) / 60_000);
  if (minutes < 1) return t('just now');
  // In the chosen language, as its words are, not the formats': the pseudo-locale is English
  const { language } = localeChoice();
  const relative = new Intl.RelativeTimeFormat(language === PSEUDO_LOCALE ? 'en' : language, { numeric: 'auto' });
  if (minutes < 60) return relative.format(-minutes, 'minute');
  const hours = Math.round(minutes / 60);
  // Still today's date, a day after the clocks went back, is hours too
  const days = dayNumber(now) - dayNumber(at);
  if (hours < 24 || days < 1) return relative.format(-hours, 'hour');
  if (days < 7) return relative.format(-days, 'day');
  const year = dateTimeFormat({ year: 'numeric' });
  return dateTimeFormat({
    month: 'short',
    day: 'numeric',
    ...(year.format(at) !== year.format(now) && { year: 'numeric' }),
  }).format(at);
}

/** How many bricks the dagboard has: its DAG's nodes that are bricks, not widgets. */
export const bricksIn = (dagboard: DagboardJson) => Object.values(dagboard.dag?.nodes ?? {}).filter((node) => node.function !== undefined).length;

/** A card's line: "2 hours ago · 7 bricks", with either part left out until it's known. */
export function dagboardLine(when: string | undefined, bricks: number | undefined): string {
  const updated = when === undefined ? undefined : when.charAt(0).toUpperCase() + when.slice(1);
  const count = bricks === undefined ? undefined : t('{bricks, plural, one {# brick} other {# bricks}}', { bricks });
  return [updated, count].filter((it) => it !== undefined).join(' · ');
}

export function Dagboards() {
  const scope = useScope();
  const { startPage, sort, view } = useHomeSettings();
  const { data, error, errorUpdatedAt, isFetching, refetch } = useAllDashboardSearchMetadata(listingOrg(scope));
  // Shown while Try again reads again, which keeps the focus, and once the list is read, the focus
  // moves to its first dagboard
  const failure = useKeptFailure({ error, errorUpdatedAt, isFetching });
  const { list, retried } = useRetryFocus<HTMLDivElement>(data !== undefined, LIST_CONTROLS);
  const { data: favourites = NO_FAVOURITES } = useUserSettings((s) => s.favoriteDashboards);
  const recent = useRecent().dagboards;
  // The welcome start page's home, after the first visit, shows them all
  const recentShown = startPage === 'recent';

  const shown = useMemo(
    () => data && (recentShown ? recentDagboards(data, recent) : sortDagboards(data, sort, favourites)),
    [data, recentShown, recent, sort, favourites],
  );
  // Recent dagboards keep the order they were opened in
  const { data: listed } = useWorkspaceSources();
  const groups = useMemo(
    () => (shown === undefined || recentShown ? [] : groupBySource(shown, ({ bucket }) => bucket, listed?.sources)),
    [shown, recentShown, listed],
  );
  const title = recentShown ? t('Recent dagboards') : t('All dagboards');
  const { classes } = useStyles();

  return (
    <Stack component="section" aria-labelledby="home-dagboards" gap={16}>
      <Group justify="space-between" gap={12}>
        <Group gap={10} align="baseline">
          <Title order={2} id="home-dagboards" fz={20} fw={650} lts="-0.01em">
            {title}
          </Title>
          {shown && (
            <Text component="span" ff="monospace" fz={12} c="dimmed" data-testid="dagboards-count">
              {shown.length}
            </Text>
          )}
        </Group>
        <Group gap={10}>
          {!recentShown && (
            <Group gap={10} wrap="nowrap">
              <Text component="label" htmlFor="home-dagboards-sort" fz={13} c="dimmed">
                {t('Sort by')}
              </Text>
              <NativeSelect
                id="home-dagboards-sort"
                classNames={{ input: classes.sort }}
                data={sorts()}
                value={sort}
                onChange={(event) => saveHomeSettings({ sort: event.currentTarget.value as DagboardSort })}
              />
            </Group>
          )}
          <ViewToggle view={view} />
        </Group>
      </Group>

      {data === undefined && failure.error === null && (
        <Box style={GRID}>
          {[0, 1, 2, 3].map((it) => (
            <Skeleton key={it} h={170} radius={14} />
          ))}
        </Box>
      )}
      {failure.error !== null && (
        <Alert color="red" title={t("Couldn't load the dagboards")}>
          <Stack gap="xs" align="flex-start">
            <Text size="sm">{failure.error.message}</Text>
            <Button
              size="xs"
              variant="default"
              onClick={() => {
                retried();
                void refetch();
              }}
            >
              {t('Try again')}
            </Button>
          </Stack>
        </Alert>
      )}
      {shown !== undefined && (
        <Stack ref={list} tabIndex={-1} gap={16}>
          {shown.length === 0 && (
            <Text size="sm" c="dimmed">
              {t('None yet.')}
            </Text>
          )}
          {shown.length > 0 &&
            (groups.length > 1 ? (
              groups.map((group) => (
                <Stack key={group.bucket} component="section" aria-label={group.title} gap={10} data-testid="dagboards-source">
                  <Text component="h3" ff="monospace" fz={11} tt="uppercase" lts="0.08em" c="dimmed" m={0}>
                    {group.title}
                  </Text>
                  <DagboardItems dagboards={group.items} view={view} favourites={favourites} onDeleted={refetch} />
                </Stack>
              ))
            ) : (
              <DagboardItems dagboards={shown} view={view} favourites={favourites} onDeleted={refetch} />
            ))}
        </Stack>
      )}
    </Stack>
  );
}

/** What takes the focus once Try again has read the list: its first dagboard. */
const LIST_CONTROLS = 'a[href]';

/** Cards or List, which this browser remembers. */
function ViewToggle({ view }: { view: DagboardView }) {
  const { classes } = useStyles();
  const button = (value: DagboardView, label: string, icon: string) => (
    <Tooltip label={label}>
      <UnstyledButton className={classes.view} aria-label={label} aria-pressed={view === value} onClick={() => saveHomeSettings({ view: value })}>
        <CustomIconWrapper icon={icon} size="xs" />
      </UnstyledButton>
    </Tooltip>
  );
  return (
    <div className={classes.views} role="group" aria-label={t('View')}>
      {button('cards', t('Cards'), CARDS_ICON)}
      {button('list', t('List'), LIST_ICON)}
    </div>
  );
}

function DagboardItems({ dagboards, view, favourites, onDeleted }: {
  dagboards: DashboardSearchData[];
  view: DagboardView;
  favourites: string[];
  /** Reads the list again once a dagboard is deleted, as the deletion drops the list the page has */
  onDeleted: () => unknown;
}) {
  const scope = useScope();
  const { toggleFavoriteDashboard } = useUserSettingsMutations();
  const items = dagboards.map((dagboard) => {
    const { org, bucket, dashboardId } = dagboard;
    return {
      dagboard,
      href: scope.links.storedDashboard(org, bucket, dashboardId),
      favourite: favourites.includes(favoriteDashboardKey(org, bucket, dashboardId)),
      toggleFavourite: () => void toggleFavoriteDashboard(org, dashboardId, bucket),
    };
  });

  return view === 'cards' ? (
    <Box style={GRID} data-view="cards">
      {items.map(({ dagboard, href, favourite, toggleFavourite }) => (
        <DagboardCard key={dagboardKey(dagboard.bucket, dagboard.dashboardId)} dagboard={dagboard} href={href}>
          <FavoriteStar favorite={favourite} name={dagboard.dashboardId} onClick={toggleFavourite} pos="absolute" top={STAR_TOP} right={34} />
          <DagboardMenu dagboard={dagboard} onDeleted={onDeleted} pos="absolute" top={STAR_TOP} right={8} />
        </DagboardCard>
      ))}
    </Box>
  ) : (
    <Paper withBorder data-view="list">
      {items.map(({ dagboard, href, favourite, toggleFavourite }, i) => (
        <Group
          key={dagboardKey(dagboard.bucket, dagboard.dashboardId)}
          wrap="nowrap"
          gap="sm"
          px="md"
          py="xs"
          style={i > 0 ? { borderTop: '1px solid var(--mantine-color-default-border)' } : undefined}
        >
          <DagboardLink href={href}>
            <Group wrap="nowrap" gap="sm">
              <CustomIconWrapper icon={dagboard.icon || DAGBOARD_ICON} size="sm" />
              <Text fw={500} truncate flex={1} title={dagboard.dashboardId}>
                {dagboard.dashboardId}
              </Text>
              <Text component="div" ff="monospace" fz={11.5} c="dimmed" style={{ flexShrink: 0 }}>
                <Line dagboard={dagboard} />
              </Text>
            </Group>
          </DagboardLink>
          <Group gap={4} wrap="nowrap">
            <FavoriteStar favorite={favourite} name={dagboard.dashboardId} onClick={toggleFavourite} />
            <DagboardMenu dagboard={dagboard} onDeleted={onDeleted} />
          </Group>
        </Group>
      ))}
    </Paper>
  );
}

/** A dagboard's picture card, which links it but for what's over it: its star. */
function DagboardCard({ dagboard, href, children }: { dagboard: DashboardSearchData; href: string; children: ReactNode }) {
  const { classes: card, cx } = useCardStyles();
  const { classes } = useStyles();
  const { snapshots } = useBackend();
  const { org, bucket, dashboardId } = dagboard;
  const picture = useQuery(dagboardPreviewQueryOptions(snapshots, { org, bucket, id: dashboardId }));
  return (
    <Box className={cx(card.card, classes.dagboard)}>
      <DagboardLink href={href} className={card.body}>
        <CardTile
          src={picture.data == null ? undefined : svgSource(picture.data)}
          icon={dagboard.icon || DAGBOARD_ICON}
          size="large"
          pending={snapshots !== undefined && picture.isPending}
        />
        <CardTitle size="large" end={TITLE_END} title={dashboardId}>
          {dashboardId}
        </CardTitle>
        <CardLine title={updatedAt(dagboard.lastUpdated)}>
          <Line dagboard={dagboard} />
        </CardLine>
      </DagboardLink>
      {children}
    </Box>
  );
}

/**
 * A dagboard's menu, beside its star: Delete, which asks first with the dialog the dagboard's own
 * Delete dagboard opens, then deletes it, and the list reads again without it. A dagboard in a
 * source the app can't write to, such as a git repo it only reads, can't be deleted, so it has no
 * menu.
 */
function DagboardMenu({ dagboard: { org, bucket, dashboardId }, onDeleted, ...position }: {
  dagboard: DashboardSearchData;
  onDeleted: () => unknown;
  pos?: 'absolute';
  top?: number;
  right?: number;
}) {
  const { data: listed } = useWorkspaceSources();
  const { mutateAsync: deleteDashboard } = useDashboardDeleter();
  const source = sourceOfBucket(bucket, listed?.sources);
  if (source !== undefined && !source.status.writable) {
    return null;
  }
  const remove = () =>
    openContextModal({
      modal: 'DeletionModal',
      title: t('Delete {name}', { name: dashboardId }),
      withCloseButton: false,
      innerProps: {
        message: t('This will delete the dagboard "{name}".', { name: dashboardId }),
        subtitle: t("This can't be undone"),
        confirmButtonText: t('Delete'),
        onDelete: async () => {
          await deleteDashboard({ org, bucket, dashboardId });
          await onDeleted();
        },
      },
    });
  return (
    <Menu position="bottom-end" shadow="md" withinPortal>
      <Menu.Target>
        <ActionIcon variant="subtle" color="gray" size="sm" aria-label={t('Actions for {name}', { name: dashboardId })} data-dagboard-menu {...position}>
          <CustomIconWrapper icon={MENU_ICON} size="sm" />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item
          color="red"
          // The theme's red text, which passes AA, where the item's own is red.6
          c="var(--mantine-color-red-text)"
          leftSection={<CustomIconWrapper icon={DELETE_ICON} size="sm" />}
          onClick={remove}
        >
          {t('Delete')}
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}

/** The link to a dagboard, which a card or a row is, but for its star and its menu. */
function DagboardLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  return (
    <Anchor
      component={Link}
      to={href}
      // As ui-core's list names its cards
      className={className === undefined ? 'dashboard-card' : `dashboard-card ${className}`}
      underline="never"
      c="inherit"
      display="block"
      flex={1}
      miw={0}
    >
      {children}
    </Anchor>
  );
}

/** When the dagboard was last updated, in full. */
const updatedAt = (lastUpdated: string) => (updatedWhen(lastUpdated) === undefined ? undefined : t('Updated {date}', { date: formatDate(new Date(lastUpdated), true) }));

/** The dagboard's line: when it was updated, and how many bricks it has, once it's read. */
function Line({ dagboard: { org, bucket, dashboardId, lastUpdated } }: { dagboard: DashboardSearchData }) {
  const { dagboardRepository } = useBackend();
  const bricks = useQuery({ ...dashboardQueryOptions(dagboardRepository, org, bucket, dashboardId), select: ({ dashboard }) => bricksIn(dashboard) });
  return dagboardLine(updatedWhen(lastUpdated), bricks.data);
}

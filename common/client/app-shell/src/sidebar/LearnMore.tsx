// The sidebar's Learn more: a menu, which opens upwards inside the sidebar's width, or beside the
// rail's icon.
//
// It has:
// - About and the edition's name;
// - the docs, when the edition has them;
// - its own pages, such as the single-user app's Pro & Enterprise with its Upcoming badge;
// - Keyboard shortcuts;
// - Hide tips or Show tips again, which the header's main menu had, and which says whether tips
//   are on and what they are;
// - the app's one tutorial, which builds a first app on a new dagboard where edit mode is offered;
// - its links out, such as Discord and GitHub;
// - the Terms of Service and Privacy Policy, among its legal documents;
// - and the third-party licences it ships.
//
// The shell has its pages; the edition gives the rest through the `learnMore` and `docs` slots.
// The docs and the legal documents are the host's pages, which their items load, when the
// edition's `sitePages` names them.
import type { ReactElement } from 'react';
import { Menu, Text, type MenuProps } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import { useEditionName } from '@microquant/ui-core/core/appearance/AppearanceProvider.tsx';
import { useShellSlots, type LearnMoreSlot, type PageLink, type SitePages } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { useTipsToggle } from '@microquant/ui-core/core/tips/useTipsSaver.ts';
import { useShowFirstAppAgain } from '@microquant/ui-core/core/tips/useShowFirstAppAgain.ts';
import { useEditOffered } from '@microquant/ui-core/dashboards/edit-mode/edit-offered.ts';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { INFO_ICON } from '@microquant/ui-kit/core/utils/constants.ts';
import { Link } from '@tanstack/react-router';
import { docsLink, legalLink } from '../page-links.ts';
import { UpcomingBadge } from '../Upcoming.tsx';

/**
 * An item of the menu: a link out, in a new tab, a page of the app's or the host's, or a modal, with
 * a badge on its right and a line under its title that says what it is, if any.
 */
type LearnMoreItem = { title: string; icon: string; badge?: string; description?: string } & ({ href: string } | PageLink | { onClick: () => void });

/** The legal documents that the menu lists, by their path, with their icons. */
const MENU_LEGAL: Record<string, string> = { terms: 'tabler:file-text', privacy: 'tabler:shield-lock' };

/**
 * The menu's items, in its order, for the edition's name and its part of Learn more, and whether it
 * has docs and licences, where the host serves its docs and legal documents, whether tips are on and
 * what switches them, and what asks for the first-app tutorial again.
 */
export function learnMoreItems(
  edition: string | undefined,
  { pages = [], links = [], legal = [] }: LearnMoreSlot,
  {
    docs,
    licenses,
    sitePages,
    tips,
    showFirstApp,
  }: { docs?: boolean; licenses?: string; sitePages?: SitePages; tips?: { on: boolean; toggle: () => void }; showFirstApp?: () => void },
): LearnMoreItem[] {
  const items: (LearnMoreItem | false | undefined)[] = [
    { title: edition === undefined ? t('About the app') : t('About {edition}', { edition }), icon: INFO_ICON, to: '/about' },
    docs === true && { title: t('Docs'), icon: 'tabler:book', ...docsLink(sitePages) },
    ...pages,
    { title: t('Keyboard shortcuts'), icon: 'tabler:keyboard', to: '/shortcuts' },
    tips !== undefined && {
      title: tips.on ? t('Hide tips') : t('Show tips again'),
      description: t('Short tips on the dagboard, edit mode and the brick editors'),
      icon: 'tabler:bulb',
      onClick: tips.toggle,
    },
    showFirstApp !== undefined && { title: t('Tutorial: build your first app'), icon: 'tabler:route', onClick: showFirstApp },
    ...links,
    ...legal.flatMap(({ path, title }) => {
      const icon = MENU_LEGAL[path];
      return icon === undefined ? [] : [{ title, icon, ...legalLink(sitePages, path) }];
    }),
    licenses !== undefined && { title: t('Licences'), icon: 'tabler:license', to: '/licences' },
  ];
  return items.filter((item): item is LearnMoreItem => !!item);
}

interface LearnMoreProps {
  /** What opens the menu: the sidebar's row, or the rail's icon. */
  target: ReactElement;
  /**
   * Where the menu opens: `top`, above the sidebar's row and as wide as it, or beside the rail's
   * icon.
   */
  position: Extract<MenuProps['position'], 'top' | 'right-end'>;
}

export function LearnMore({ target, position }: LearnMoreProps) {
  const { learnMore = {}, docs, licenses, sitePages } = useShellSlots();
  const edition = useEditionName();
  const tips = useTipsToggle();
  const showFirstApp = useShowFirstAppAgain();
  // The tutorial builds in edit mode, which a phone's screen doesn't have: there it would only
  // open an empty dagboard
  const editOffered = useEditOffered();
  const above = position === 'top';
  return (
    <Menu position={position} width={above ? 'target' : undefined} offset={above ? 4 : 8} shadow="md" withinPortal>
      <Menu.Target>{target}</Menu.Target>
      <Menu.Dropdown miw={above ? undefined : 220}>
        <Menu.Label>{t('Learn more')}</Menu.Label>
        {learnMoreItems(edition, learnMore, { docs: docs !== undefined, licenses, sitePages, tips, showFirstApp: editOffered ? showFirstApp : undefined }).map((item) => {
          const sections = {
            leftSection: <CustomIconWrapper icon={item.icon} size="sm" />,
            rightSection: item.badge && <UpcomingBadge label={item.badge} />,
          };
          const label =
            item.description === undefined ? (
              item.title
            ) : (
              <>
                {item.title}
                <Text size="xs" c="dimmed">
                  {item.description}
                </Text>
              </>
            );
          if ('href' in item) {
            return (
              <Menu.Item key={item.title} component="a" href={item.href} target="_blank" rel="noopener noreferrer" {...sections}>
                {label}
              </Menu.Item>
            );
          }
          if ('to' in item) {
            return (
              <Menu.Item key={item.title} component={Link} to={item.to} reloadDocument={item.reloadDocument} {...sections}>
                {label}
              </Menu.Item>
            );
          }
          return (
            <Menu.Item key={item.title} onClick={item.onClick} {...sections}>
              {label}
            </Menu.Item>
          );
        })}
      </Menu.Dropdown>
    </Menu>
  );
}


import { t } from '@microquant/model/core/i18n/locale';
import {
  ActionIcon,
  AppShell,
  Flex,
  Group,
  rem,
  UnstyledButton,
} from '@mantine/core';
import { createStyles } from '@mantine/emotion';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import {
  Link,
  useCanGoBack,
  useLocation,
  useRouter,
} from '@tanstack/react-router';

import DataListProcessing from '../../../../dashboards/dashboards-page/components/data-list-processing/DataListProcessing.tsx';
import { useHasAssistant } from '../../../ai-assistant/hooks/useAskAssistant.ts';
import OpenAIAssistantButton from '../../../ai-assistant/OpenAiAssistantButton.tsx';
import useAppRouter from '../../../hooks/useAppRouter.tsx';
import useLayoutStore, { useListControlsInHeader } from '../../../hooks/useLayoutStore.ts';
import useOverlayStore from '../../../hooks/useOverlayStore.ts';
import SearchBar from '../../../overlays/spotlight/SearchBar.tsx';
import { useScope } from '../../../tenant/TenantProvider.tsx';
import { getIsMobile } from '../../../utils/getIsMobile.ts';
import { useDrawerShown, useRightDrawer, useWide } from '../drawers/drawer-store.ts';
import { MenuToggle } from '../drawers/MenuToggle.tsx';
import MainLogo from './MainLogo.tsx';

const useStyles = createStyles((theme) => ({
  header: {
    zIndex: 200,
    boxShadow: theme.shadows.xs,
  },
}));

/**
 * The header: the left drawer's menu button at its start while the drawer isn't docked, the
 * logo, the search, and the assistant's robot always last, with no menu on the right. It's
 * `inert` while a phone's sheet is over it.
 */
export function MainHeader({ inert = false }: { inert?: boolean }) {
  // global state
  const pathname = useLocation({
    select: (location) => location.pathname,
  });
  // Not on a page that keeps the assistant away, such as the single-user app's home
  const assistantOffered = useRightDrawer((drawer) => drawer.offered);
  const hasAssistant = useHasAssistant() && assistantOffered;

  // state
  const { classes } = useStyles();
  const { push } = useAppRouter();
  const scope = useScope();
  const home = scope.links.home(scope.rootOrg);
  const canGoBack = useCanGoBack();
  const { history } = useRouter();
  // A page that shows its navbar in place of the header, as the single-user app's do, has
  // the header on a phone and while the navbar is closed, with the whole logo. Search is the
  // navbar's, and the page's name its own
  const navbarInPlace = useLayoutStore((s) => !s.header);
  // The left drawer: the main menu, and the page's navbar
  const hasLeft = useLayoutStore((s) => s.header || s.Navbar !== null);
  const wide = useWide();
  const leftShown = useDrawerShown('left');
  const leftDocked = wide && leftShown;
  const setActiveOverlay = useOverlayStore((s) => s.setActiveOverlay);

  // local vars

  const isMobile = getIsMobile();
  const listControls = useListControlsInHeader();
  // A phone shows a dagboard's inputs in a drawer, which its button opens, before the robot: on
  // any page with one, such as a source's preview
  const hasInputsDrawer = useOverlayStore((s) => s.inputsDrawers > 0);

  return (
    <AppShell.Header
      inert={inert}
      style={{
        backgroundColor: 'var(--mantine-color-header-background)',
      }}
      className={classes.header}
      px="md"
    >
      <Flex align="center" w="100%" h="100%">
        <Group
          w="100%"
          gap="sm"
          justify="space-between"
          align="center"
          wrap="nowrap"
        >
          <Group wrap="nowrap" gap="xs" style={{ flexShrink: 0 }}>
            {hasLeft && !leftDocked && <MenuToggle />}

            {isMobile && pathname !== home && !navbarInPlace ? (
              <ActionIcon
                component="a"
                href={home}
                variant="subtle"
                aria-label={t('Go Home')}
                radius="md"
                size={rem(40)}
                onClick={(e) => {
                  e.preventDefault();
                  if (canGoBack) {
                    history.go(-1);
                  } else {
                    push(home);
                  }
                }}
              >
                <CustomIcon icon="tabler:chevron-left" />
              </ActionIcon>
            ) : (
              <UnstyledButton
                component={Link}
                to={home}
                onClick={(e) => {
                  e.preventDefault();
                  if (!isMobile || navbarInPlace) push(home);
                }}
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                miw={40}
                data-tour="home-button"
                aria-label={t('Go Home')}
              >
                {/* Whole, between the menu button and the assistant, on the narrowest phones */}
                <MainLogo h={navbarInPlace ? 28 : undefined} />
              </UnstyledButton>
            )}
          </Group>

          {!navbarInPlace && (
            <Group
              justify="center"
              w={isMobile ? '100%' : '70%'}
              h="40px"
              miw={0}
              wrap="nowrap"
            >
              <SearchBar />

              {listControls && <DataListProcessing />}
            </Group>
          )}

          {/* The robot last, and no menu after it */}
          <Group wrap="nowrap" gap={0} style={{ flexShrink: 0 }}>
            {hasInputsDrawer && (
              <ActionIcon
                variant="subtle"
                aria-label={t('Open the inputs')}
                radius="md"
                size={rem(40)}
                onClick={() =>
                  setActiveOverlay({ type: 'mobileMenu', showInputs: true })
                }
              >
                <CustomIcon icon="tabler:adjustments-horizontal" />
              </ActionIcon>
            )}

            {hasAssistant && <OpenAIAssistantButton />}
          </Group>
        </Group>
      </Flex>
    </AppShell.Header>
  );
}

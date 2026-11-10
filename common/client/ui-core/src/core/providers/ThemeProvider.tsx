import { useEffect, type ReactNode } from 'react';
import {
  Accordion,
  ActionIcon,
  Alert,
  Anchor,
  AppShell,
  Badge,
  Box,
  CloseButton,
  createTheme,
  Divider,
  Fieldset,
  Indicator,
  Input,
  Loader,
  MantineProvider,
  Menu,
  Modal,
  NavLink,
  Notification,
  Pagination,
  Paper,
  Progress,
  ScrollArea,
  SegmentedControl,
  Switch,
  Tabs,
  Text,
  Tooltip,
  type CloseButtonProps,
  type CSSVariablesResolver,
  type MantineThemeOverride,
} from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { useColorScheme } from '@mantine/hooks';
import type { AnyRouter } from '@tanstack/react-router';
import clsx from 'clsx';
import { merge } from 'lodash-es';
import { ContextMenuProvider, useContextMenu } from 'mantine-contextmenu';

import classes from '../styles/global-style.module.css';
import { default as themeClasses } from './ThemeProvider.module.css';
// global CSS
import '@mantine/core/styles.css';
import '@mantine/core/styles.layer.css';
import '@mantine/dates/styles.css';
import '@mantine/notifications/styles.css';
import '@mantine/spotlight/styles.css';
import '@mantine/tiptap/styles.css';
import 'mantine-contextmenu/styles.layer.css';
import 'mantine-react-table-open/styles.css';
import '../styles/globals.css';

import { useT } from '@microquant/ui-kit/core/i18n/useT.ts';
import { BRICK_COLORS } from '@microquant/ui-kit/core/icons/brick-icons.ts';
import { DEFAULT_PRIMARY_COLOR } from '@microquant/ui-kit/core/utils/constants.ts';
import {
  MANTINE_8_THEME,
  withMantine8Variables,
} from '@microquant/ui-kit/core/utils/mantine-8-look.ts';
import { normalColorPalette } from '@microquant/widgets/shared/utils/colors-util.ts';

import {
  KIND_TINT,
  KIND_TINT_VARIABLE,
} from '../../dashboards/graph/runtime-box.ts';
import { wireColorVariables } from '../../dashboards/graph/wire-state.ts';
import { useAppearance } from '../appearance/hooks/useAppearance.ts';
import { useForcedTheme, type ForcedTheme } from '../hooks/useForcedTheme.ts';
import { RendererLogger } from '../logging/utils/logger.ts';
import { useAppliedColorScheme } from '../user-settings/index.ts';
import { LIGHT_VARIANT_TEXT, primaryLightText } from './light-variant-text.ts';
import {
  primaryContrastVariantColors,
  primaryFillText,
  primaryText,
} from './primary-contrast.ts';

/** How long, in ms, a tooltip stays open once the pointer leaves its target, time to cross onto it */
const TOOLTIP_CLOSE_DELAY = 150;

/**
 * Escape closes the right-click menu wherever the focus is. The menu's own Escape is one of
 * Mantine's hotkeys, which skip a key pressed in a field, so with the focus on one, such as a
 * switch the menu key opened it on, the menu stayed open.
 */
function CloseContextMenuOnEscape() {
  const { isContextMenuVisible, hideContextMenu } = useContextMenu();
  useEffect(() => {
    if (!isContextMenuVisible) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hideContextMenu();
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [isContextMenuVisible, hideContextMenu]);
  return null;
}

/**
 * Provides the Mantine theme, from the appearance and the user's color scheme. It sits above the
 * router's provider, so it takes the router to read a page's forced theme. `forcedTheme` forces a
 * theme over the user's, as the theme of the AI client that shows a dagboard in its frame, and the
 * page's forced theme goes over it, so that a report, which forces light, is light there too and
 * prints so. `theme` is the edition's own, what Mantine's defaults are for it, under the
 * appearance's settings.
 */
export default function ThemeProvider({
  router,
  forcedTheme,
  theme: editionTheme,
  children,
}: {
  router: AnyRouter;
  forcedTheme?: ForcedTheme;
  theme?: MantineThemeOverride;
  children: ReactNode;
}) {
  RendererLogger().info('ThemeProvider');
  // The language's text, so the theme's names follow it
  const t = useT();
  // global state
  const colorScheme = useAppliedColorScheme();

  const pageTheme = useForcedTheme(router);

  const appearanceTheme = useAppearance('theme');
  const appearanceResolver = useAppearance('resolver');

  // Over Mantine 8's variables, which Mantine 9 changed
  const resolver: CSSVariablesResolver = withMantine8Variables((resolved) =>
    merge(
      {},
      {
        variables: {
          // old org settings set fonts as CSS variables, these are for backwards compatibility
          '--font-ubuntu': 'Ubuntu, sans-serif',
          '--font-lato': 'Lato, sans-serif',
          '--font-raleway': 'Raleway, sans-serif',
        },
        light: {
          // make dimmed 1 shade darker than default(6) otherwise it causes accessibility issues
          '--mantine-color-dimmed': 'var(--mantine-color-gray-7)',
          // red text in red.9, not the primary shade's red, which can be too light to pass AA
          '--mantine-color-red-text': 'var(--mantine-color-red-9)',
          // the light variants' text, such as an Alert's title, darker where it's under AA
          ...LIGHT_VARIANT_TEXT,
          // and the primary colour's, which the appearance picks
          ...primaryLightText(resolved),
          // links and the text on the primary's fill, which pass AA whatever colour it picks
          ...primaryText(resolved).light,
          // each kind's colour, for its brick icon
          ...BRICK_COLORS.light,
          // how much of it a compact graph box's background has
          [KIND_TINT_VARIABLE]: KIND_TINT.light,
          // the graph's wires, darker on the light canvas
          ...wireColorVariables('light'),
        },
        dark: {
          // make dimmed 1 shade lighter than default(2) otherwise it causes accessibility issues
          '--mantine-color-dimmed': 'var(--mantine-color-dark-1)',
          ...primaryText(resolved).dark,
          ...BRICK_COLORS.dark,
          [KIND_TINT_VARIABLE]: KIND_TINT.dark,
          ...wireColorVariables('dark'),
        },
      },
      appearanceResolver
    )
  );

  const theme = createTheme(
    merge(
      {},
      MANTINE_8_THEME,
      {
        colors: {
          customPrimary: normalColorPalette(DEFAULT_PRIMARY_COLOR),
        },
      },
      editionTheme,
      appearanceTheme,
      {
        primaryColor: 'customPrimary',
        // A filled primary's label in the text colour that passes AA on it, as a light brand
        // colour needs, where Mantine's is always white
        variantColorResolver: primaryContrastVariantColors,
        cursorType: 'pointer' as const,
        // With the system's reduce motion on, Mantine's dialogs, drawers, menus, popovers and
        // collapses show and hide at once, as the app's own motion stops for it
        respectReducedMotion: true,
        components: {
          InputWrapper: Input.Wrapper.extend({
            styles: {
              label: {
                color: 'var(--mantine-color-dimmed)',
              },
            },
          }),
          // A link among a line's words is underlined, as its colour alone doesn't set it apart
          Anchor: Anchor.extend({
            classNames: { root: themeClasses.anchor },
          }),
          ActionIcon: ActionIcon.extend({
            defaultProps: {
              variant: 'transparent',
              color:
                colorScheme === 'dark'
                  ? 'var(--mantine-color-text)'
                  : 'var(--mantine-color-dimmed)',
            },
          }),
          // A tooltip is never wider than the screen: a long one, as a phone's tap shows, wraps
          // rather than running off the edge and widening the page. A short one keeps to one
          // line, and one given its own width keeps it. The pointer can move from its target onto
          // it, as a magnifier user does to read it: it takes the pointer, and stays open over the
          // short gap between them, then while the pointer is on it
          Tooltip: Tooltip.extend({
            defaultProps: { closeDelay: TOOLTIP_CLOSE_DELAY },
            styles: {
              tooltip: {
                pointerEvents: 'auto',
                width: 'max-content',
                maxWidth: 'calc(100vw - 16px)',
                whiteSpace: 'normal',
              },
            },
          }),
          Switch: Switch.extend({
            styles: {
              label: {
                color: 'var(--mantine-color-dimmed)',
              },
            },
            defaultProps: {
              styles: {
                track: {
                  border: '1px solid var(--mantine-color-default-border)',
                },
              },
            },
          }),
          AppShell: AppShell.extend({
            styles: {
              header: {
                backgroundColor: 'var(--mantine-color-header-background)',
                borderColor: 'var(--mantine-color-default-border)',
              },
              aside: {
                borderColor: 'var(--mantine-color-default-border)',
              },
              navbar: {
                borderColor: 'var(--mantine-color-default-border)',
              },
            },
          }),
          Divider: Divider.extend({
            styles: {
              root: {
                borderColor: 'var(--mantine-color-default-border)',
              },
            },
          }),
          Accordion: Accordion.extend({
            styles: {
              item: {
                borderColor: 'var(--mantine-color-default-border)',
              },
            },
          }),
          Fieldset: Fieldset.extend({
            styles: {
              root: {
                borderColor: 'var(--mantine-color-default-border)',
              },
            },
          }),
          Input: Input.extend({
            classNames: {
              input: themeClasses.input,
            },
          }),
          Notification: Notification.extend({
            classNames: {
              description: themeClasses.notificationDescription,
            },
            // A word longer than the line, such as a brick's path in an error, wraps, where
            // Mantine cuts it with an ellipsis and its end is lost, as on a phone or with wider
            // letter spacing
            styles: {
              title: { overflowWrap: 'anywhere' },
              description: { overflowWrap: 'anywhere' },
            },
          }),
          // A word longer than the line, such as a dagboard named in one long word, wraps in a
          // dialog's title and in an alert's title and message, as a delete's warning names what
          // it deletes, where it ran past the dialog's edge and was cut
          Modal: Modal.extend({
            styles: { title: { overflowWrap: 'anywhere' } },
          }),
          Alert: Alert.extend({
            styles: {
              title: { overflowWrap: 'anywhere' },
              message: { overflowWrap: 'anywhere' },
            },
          }),
          // A line cut with an ellipsis takes its direction from its first letter, so a name in
          // Arabic or Hebrew, which reads from the right, keeps its start and loses its end, as a
          // Latin one does. Laid out left to right, it overflowed at its right edge, where it
          // begins. Text cut at its start already sets its own direction to cut there
          Text: Text.extend({
            styles: (_theme, { truncate }) =>
              truncate === true || truncate === 'end'
                ? { root: { unicodeBidi: 'plaintext' } }
                : {},
          }),
          NavLink: NavLink.extend({
            styles: (_theme, { noWrap }) =>
              noWrap ? { body: { unicodeBidi: 'plaintext' } } : {},
          }),
          Paper: Paper.extend({
            styles: {
              root: {
                borderColor: 'var(--mantine-color-default-border)',
              },
            },
          }),
          Tabs: Tabs.extend({
            classNames: {
              list: classes.tabsList,
              // The open tab's line, in forced colours too
              tab: themeClasses.tab,
            },
          }),
          // A spinner keeps its gap, and a loading bar its fill, in forced colours too
          Loader: Loader.extend({
            classNames: { root: themeClasses.loader },
          }),
          Progress: Progress.extend({
            classNames: { section: themeClasses.progressSection },
          }),
          // The chosen segment, in forced colours too
          SegmentedControl: SegmentedControl.extend({
            classNames: {
              indicator: themeClasses.segmentIndicator,
            },
          }),
          Menu: Menu.extend({
            styles: {
              dropdown: {
                borderColor: 'var(--mantine-color-default-border)',
              },
              divider: {
                borderColor: 'var(--mantine-color-default-border)',
              },
            },
          }),
          ScrollArea: ScrollArea.extend({
            styles: {
              viewport: { '& > div': { display: 'block !important' } },
            },
          }),
          // An Indicator's label, as a widget's number in edit mode, and Pagination's current page,
          // on the primary's fill, in the text colour that passes AA on it, as a filled Button's
          Indicator: Indicator.extend({
            vars: (theme, props) => ({
              root: { '--indicator-text-color': primaryFillText(theme, props) },
            }),
          }),
          Pagination: Pagination.extend({
            vars: (theme, props) => ({
              root: { '--pagination-active-color': primaryFillText(theme, props) },
            }),
          }),
          Badge: Badge.extend({
            styles: {
              label: { textTransform: 'none' },
            },
          }),
          // A close (×) button's name, which Mantine's has none of, for every dialog's, drawer's and
          // notification's, where it doesn't name its own
          CloseButton: CloseButton.extend({
            // Its props don't list a button's own, which it takes
            defaultProps: { 'aria-label': t('Close') } as Partial<CloseButtonProps>,
          }),
        },
      }
    )
  );

  // The tab's icon follows the system's scheme, as the browser's tab strip does, rather than the
  // one the page shows, which Settings can pick against it: the light mark on a dark strip, and
  // the dark mark on a light one
  const systemColorScheme = useColorScheme(undefined, {
    getInitialValueInEffect: false,
  });
  useEffect(() => {
    if (systemColorScheme === 'dark') {
      const faviconElement = document.querySelector('link[rel="icon"]');
      if (
        faviconElement &&
        faviconElement instanceof HTMLLinkElement &&
        faviconElement.href.includes('favicon-dark.ico')
      ) {
        faviconElement.setAttribute('href', '/favicon-light.ico');
      }
    } else {
      const faviconElement = document.querySelector('link[rel="icon"]');
      if (
        faviconElement &&
        faviconElement instanceof HTMLLinkElement &&
        faviconElement.href.includes('favicon-light.ico')
      ) {
        faviconElement.setAttribute('href', '/favicon-dark.ico');
      }
    }
  }, [systemColorScheme]);

  const shownColorScheme = pageTheme || forcedTheme || colorScheme;

  return (
    <MantineProvider
      theme={theme}
      stylesTransform={emotionTransform}
      // Mantine sets its default scheme on the page first, and the forced one after a paint, so a
      // dark page would flash light
      defaultColorScheme={shownColorScheme}
      forceColorScheme={shownColorScheme}
      cssVariablesResolver={resolver}
    >
      <MantineEmotionProvider>
        <Box
          className={clsx(
            !theme.other?.showBorders && classes.hideBorders,
            !theme.other?.showShadows && classes.hideShadows
          )}
        >
          <ContextMenuProvider>
            <CloseContextMenuOnEscape />
            {children}
          </ContextMenuProvider>
        </Box>
      </MantineEmotionProvider>
    </MantineProvider>
  );
}

// The shell's theme: what Mantine's defaults are for the app's look, under the edition's
// appearance, which gives its colours, fonts, corners, buttons and charts.
// The app's look has what isn't a setting: greys tinted with the primary teal,
// papers as round as cards, floating menus with a shadow, and dialogs over a dim of the ink with
// room inside and a border that outlines them against it. theme.css holds the colours that differ
// between the schemes.
import { Menu, Modal, Paper, Popover, Title, type MantineThemeOverride } from '@mantine/core';

/** The greys, tinted with the primary teal, from the panels' to the ink. */
export const APP_GRAYS = [
  '#F4F7F7',
  '#EEF2F3',
  '#E2E8EA',
  '#DCE4E6',
  '#CBD6D9',
  '#9AA9AE',
  '#63757C',
  '#55676E',
  '#26373E',
  '#10212A',
] as const;

export const APP_THEME: MantineThemeOverride = {
  colors: { gray: [...APP_GRAYS] },
  components: {
    Paper: Paper.extend({ defaultProps: { radius: 'lg' } }),
    Menu: Menu.extend({ defaultProps: { shadow: 'md' } }),
    Popover: Popover.extend({ defaultProps: { shadow: 'md' } }),
    Modal: Modal.extend({
      defaultProps: {
        padding: 'lg',
        shadow: 'xl',
        overlayProps: { color: APP_GRAYS[9], backgroundOpacity: 0.42, blur: 0 },
      },
      styles: {
        title: { fontSize: 'var(--mantine-font-size-lg)', fontWeight: 650 },
        // Every dialog, those opened through Mantine's modals manager too, takes this: a line just
        // outside its edge, drawn as an outline, which, unlike a border, adds nothing to its size,
        // so a dialog of a set height, as Settings is, keeps it. Outside, the dialog's own panes,
        // which may have a background of their own, can't paint over it. A dialog's content is a
        // Paper, whose theme's rules come after this one, so the selector is doubled to come
        // first. Without theme.css, the line falls back to the appearance's own border colour
        content: {
          '&&': {
            outline: '1px solid var(--app-dialog-border, var(--mantine-color-default-border))',
            outlineOffset: 0,
          },
        },
      },
    }),
    Title: Title.extend({ styles: { root: { letterSpacing: '-0.02em' } } }),
  },
};

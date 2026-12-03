// The sidebar's and its rail's styles: the canvas's colours, as the panel's variables in light and
// dark, and the classes of its rows, its fields, its labels, its foot and the rail's buttons. Its
// text sizes are in rem, as Mantine's are, so they grow with the browser's text size.
import { rem } from '@mantine/core';
import { createStyles } from '@mantine/emotion';
import type { BrandMark } from '@microquant/ui-kit/core/common/common-loaders/brand-loader.ts';

/**
 * The canvas's colours, as variables of the sidebar, and their dark counterparts. The muted text is
 * the nearest of the app's greys that passes AA on the panel, gray.7, and in dark the theme's dimmed
 * text, as dark.2 doesn't.
 */
export const LIGHT = {
  '--sidebar-panel': '#F4F7F7',
  '--sidebar-line': '#E2E8EA',
  '--sidebar-ink': '#10212A',
  '--sidebar-on-ink': '#FFFFFF',
  '--sidebar-text': '#26373E',
  '--sidebar-muted': '#55676E',
  '--sidebar-hover': '#E8EEEF',
  '--sidebar-field': '#FFFFFF',
  '--sidebar-field-line': '#DCE4E6',
  '--sidebar-accent': '#1F7A7F',
  '--sidebar-accent-line': '#9CC9CB',
  '--sidebar-brick': '#9A5B0C',
};
export const DARK: typeof LIGHT = {
  '--sidebar-panel': 'var(--mantine-color-dark-8)',
  '--sidebar-line': 'var(--mantine-color-dark-4)',
  '--sidebar-ink': 'var(--mantine-color-gray-0)',
  '--sidebar-on-ink': 'var(--mantine-color-dark-9)',
  '--sidebar-text': 'var(--mantine-color-dark-0)',
  '--sidebar-muted': 'var(--mantine-color-dimmed)',
  '--sidebar-hover': 'var(--mantine-color-dark-6)',
  '--sidebar-field': 'var(--mantine-color-dark-7)',
  '--sidebar-field-line': 'var(--mantine-color-dark-4)',
  '--sidebar-accent': '#5FB3B7',
  '--sidebar-accent-line': '#2F6F73',
  '--sidebar-brick': '#E5A04A',
};

/** The font of the groups' labels and the bricks' names. */
export const MONO = 'var(--mantine-font-family-monospace)';

export const useStyles = createStyles((_theme, { mark }: { mark: BrandMark | undefined }, u) => ({
  // It scrolls as a whole in a window shorter than its fixed parts, as at 400% zoom or with
  // larger text, so its foot stays in reach
  panel: {
    height: '100%',
    overflowY: 'auto',
    backgroundColor: 'var(--sidebar-panel)',
    color: 'var(--sidebar-ink)',
    [u.light]: LIGHT,
    [u.dark]: DARK,
  },
  // A row: a recent one, Learn more and Settings
  item: {
    minHeight: 36,
    padding: '0 10px',
    borderRadius: 9,
    color: 'var(--sidebar-text)',
    '&:hover': { backgroundColor: 'var(--sidebar-hover)', color: 'var(--sidebar-ink)' },
    '&[data-active]': {
      backgroundColor: 'var(--sidebar-field)',
      boxShadow: '0 0 0 1px var(--sidebar-line)',
      color: 'var(--sidebar-ink)',
      fontWeight: 600,
    },
    '&[data-active]:hover': { backgroundColor: 'var(--sidebar-field)' },
  },
  itemLabel: { fontSize: rem(14) },
  // A row with an action, as its star, which shows with the pointer or the focus on the
  // row, or always on a screen without a pointer, and a favorite's always in a group that lists
  // other ones too
  actionRow: {
    position: 'relative',
    '& > a': { paddingRight: 34 },
    '& [data-star]': { position: 'absolute', top: 7, right: 6, opacity: 0 },
    '&:hover [data-star], &:focus-within [data-star], &[data-marked] [data-star][data-favorite]': { opacity: 1 },
    '@media (hover: none)': { '& [data-star]': { opacity: 1 } },
  },
  itemSection: { color: 'var(--sidebar-muted)', marginInlineEnd: 10 },
  make: {
    minHeight: 42,
    borderRadius: 11,
    backgroundColor: 'var(--sidebar-ink)',
    color: 'var(--sidebar-on-ink)',
    fontWeight: 600,
    fontSize: rem(14.5),
    '&:hover': { backgroundColor: 'var(--sidebar-accent)', color: '#FFFFFF' },
  },
  search: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    minHeight: 38,
    padding: '0 10px',
    borderRadius: 10,
    border: '1px solid var(--sidebar-field-line)',
    backgroundColor: 'var(--sidebar-field)',
    color: 'var(--sidebar-muted)',
    fontSize: rem(14),
    '&:hover': { borderColor: 'var(--sidebar-accent-line)' },
  },
  label: {
    fontFamily: MONO,
    fontSize: rem(11),
    fontWeight: 400,
    letterSpacing: '0.08em',
    textTransform: 'uppercase',
    color: 'var(--sidebar-muted)',
    margin: 0,
  },
  // A group's Show all, beside its label: a link's look, as it opens Search rather than a page
  showAll: {
    padding: '1px 6px',
    borderRadius: 6,
    fontSize: rem(12),
    fontWeight: 500,
    color: 'var(--sidebar-accent)',
    '&:hover': { textDecoration: 'underline', backgroundColor: 'var(--sidebar-hover)' },
  },
  empty: { padding: '4px 10px', fontSize: rem(13), lineHeight: 1.45, color: 'var(--sidebar-muted)' },
  dot: { flex: 'none', width: 8, height: 8, borderRadius: '50%' },
  // A favorite's mark in a rail's menu
  menuStar: { color: 'var(--mantine-color-yellow-filled)', display: 'flex' },
  // Its own colours, since the rail's menus are outside the panel
  // A brick's icon draws in its kind's colour
  brickMark: { fontFamily: MONO, fontSize: rem(12) },
  // A group's icon draws in the sidebar's icon colour, as the others do, Link's too, not in its
  // kind's, so none stands out
  groupIcon: { display: 'flex', '--mq-link-brick-color': 'currentColor' },
  brickName: { fontFamily: MONO, fontSize: rem(13.5) },
  // The source a row's dagboard or brick is in, when it isn't the workspace
  source: { fontSize: rem(12), color: 'var(--sidebar-muted)' },
  // A foot entry with a status, as Link AI
  card: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    padding: '0 12px',
    borderRadius: 11,
    border: '1px solid var(--sidebar-accent-line)',
    backgroundColor: 'var(--sidebar-field)',
    color: 'var(--sidebar-ink)',
    fontWeight: 600,
    fontSize: rem(14),
    '&:hover': { borderColor: 'var(--sidebar-accent)' },
  },
  status: { marginLeft: 'auto', fontSize: rem(12), fontWeight: 500, color: 'var(--sidebar-brick)' },
  foot: { borderTop: '1px solid var(--sidebar-line)', paddingTop: 8 },
  iconButton: {
    width: 40,
    height: 40,
    minWidth: 40,
    minHeight: 40,
    borderRadius: 10,
    color: 'var(--sidebar-muted)',
    '&:hover': { backgroundColor: 'var(--sidebar-hover)', color: 'var(--sidebar-ink)' },
  },
  // The rail's mark, in the wordmark's ink and teal, as the sidebar's logo has them
  railHome: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 40,
    height: 40,
    borderRadius: 10,
    '&:hover': { backgroundColor: 'var(--sidebar-hover)' },
    // At the home, selected as an open row is
    '&[aria-current="page"]': { backgroundColor: 'var(--sidebar-field)', boxShadow: '0 0 0 1px var(--sidebar-line)' },
    ...(mark && {
      [u.light]: { '--brand-ink': mark.colors.light.ink, '--brand-accent': mark.colors.light.accent },
      [u.dark]: { '--brand-ink': mark.colors.dark.ink, '--brand-accent': mark.colors.dark.accent },
    }),
  },
  railNew: {
    width: 40,
    height: 40,
    minWidth: 40,
    minHeight: 40,
    borderRadius: 11,
    margin: '6px 0',
    backgroundColor: 'var(--sidebar-ink)',
    color: 'var(--sidebar-on-ink)',
    '&:hover': { backgroundColor: 'var(--sidebar-accent)', color: '#FFFFFF' },
  },
}));

/** The sidebar's classes, which its parts are passed. */
export type Classes = ReturnType<typeof useStyles>['classes'];

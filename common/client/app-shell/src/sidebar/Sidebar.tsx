// The sidebar, in ui-core's navbar slot, in place of its header, on every page, and the one menu:
// a tinted panel with
// - the logo, Make as a full-width button, which opens Make's dialog, and Search as a field at
//   the top;
// - the shell's sections, such as the samples;
// - then the favorites and the ones opened last, as Settings → Home says: by default one group
//   per kind, Dagboards, Bricks and Link Bricks, each with its favorites first, starred, then the
//   ones opened last, under small mono labels. Each dagboard has a dot of its colour and each
//   brick its kind's icon, each row a star that stars or unstars it on hover, and one of a source
//   the user added beside the workspace that source's title under its name;
// - and at the foot Learn more, whose menu opens upwards, the shell's entries, such as Link AI as
//   a card while no AI is linked, and Settings.
//
// Its collapse button turns it into a rail of icons with tooltips, which starts with the edition's
// symbol where the sidebar has the logo, where Make is filled and each group is a menu, its icon
// in the sidebar's icon colour, the bricks' the plain brick, and its expand button turns it back.
//
// It's the left drawer, with no close button, as it's never closed: on a phone it's a sheet that
// the header's menu button opens and its collapse button closes, as the scrim, a swipe and Escape
// do, and never a rail.
//
// N opens Make's dialog, as ⌘ + K opens Search, when the focus isn't in a field: keys that only
// Learn more's Keyboard shortcuts shows.
//
// Its parts are in panel/ beside it: the styles (styles.ts), the sidebar expanded (Expanded.tsx)
// with its rows, groups and foot, the rail (Rail.tsx) with its icons and menus, the key N
// (useMakeKey.ts), the groups both show (useSidebarGroups.ts), and which page is open (open-page.ts).
import { useLeftDrawer, useWide } from '@microquant/ui-core/core/layouts/main-layout/drawers/drawer-store.ts';
import { useShellSlots } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { Expanded } from './panel/Expanded.tsx';
import { Rail } from './panel/Rail.tsx';
import { useStyles } from './panel/styles.ts';
import { useMakeKey } from './panel/useMakeKey.ts';

export { DARK, LIGHT } from './panel/styles.ts';

export function Sidebar() {
  const rail = useLeftDrawer((drawer) => drawer.state === 'rail');
  const { loaderMark } = useShellSlots();
  const { classes } = useStyles({ mark: loaderMark });
  const narrow = !useWide();
  useMakeKey();
  return rail && !narrow ? <Rail classes={classes} /> : <Expanded classes={classes} narrow={narrow} />;
}

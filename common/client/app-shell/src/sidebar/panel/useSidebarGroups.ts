// The sidebar's and its rail's groups of favorites and recent ones.
import { useHomeSettings } from '../../home/settings.ts';
import { sidebarGroups, type SidebarGroup } from '../groups.ts';
import { useBricks, useDagboards } from '../useRecentItems.ts';

/** The groups of favorites and recent ones, as Settings → Home says. */
export function useSidebarGroups(): SidebarGroup[] {
  const { sidebarLists, recentShown } = useHomeSettings();
  const dagboards = useDagboards();
  const bricks = useBricks();
  return sidebarGroups(sidebarLists, recentShown, dagboards, bricks);
}

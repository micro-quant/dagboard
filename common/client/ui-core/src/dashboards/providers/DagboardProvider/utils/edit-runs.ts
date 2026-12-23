// The dagboard computed again after the user changed an input or edited its bricks: the step at
// which a visitor has made a dagboard their own. The edition's analytics count it once per
// dagboard while the page is open, so a user who keeps playing with the same dagboard counts once.
import type { ShellSlots } from "../../../../core/layouts/main-layout/ShellSlots.tsx";

/** The dagboards counted while the page is open, by their org, bucket and id. */
const counted = new Set<string>();

/**
 * Counts the run after an edit of the dagboard `dagboardKey` with `track`, unless this page counted
 * that dagboard's already. The key stays in the page: the event names no dagboard.
 */
export function countRunAfterEdit(
  dagboardKey: string,
  track: ShellSlots["track"],
): void {
  if (counted.has(dagboardKey)) {
    return;
  }
  counted.add(dagboardKey);
  track?.("Dagboard rerun after edit", {});
}

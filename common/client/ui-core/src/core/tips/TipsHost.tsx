// The first-use tips: a small popover, with no backdrop, that points at a control. It shows
// the first set whose trigger holds and that the user hasn't seen, once one of its anchors is on
// screen, one tip at a time, and skips a tip whose anchor isn't on screen, or whose anchor's
// replacement is. A set is saved as seen before it shows, so a reload doesn't show it again, and it
// closes when its trigger lets go. It goes beside its anchor where it covers none of the dagboard's
// results, where there's such a place, and neither drawer, such as the assistant's.
// A dialog's set, such as the brick picker's, shows over the page's, and its tips go beside the
// dialog where there's room, and else over it, covering as little of its fields as they can. Its
// tips point at the dialog on top only, so it closes once another dialog opens over its own, as the
// brick's editor does over the picker. A page's set waits while any dialog is open, whose
// overlay would take its clicks, and comes back at the tip where it stopped once none is.
// "Don't show tips" turns them all off until the menus' "Show tips again". The popover
// doesn't take the focus: Esc closes it, from inside it or with nothing focused, and Tab moves
// between its buttons. On a narrow screen it's a sheet at the bottom.
import { canShow } from './anchors.ts';
import { DIALOG_TIP_SETS } from './tip-set-ids.ts';
import TipPopover from './tips-host/TipPopover.tsx';
import { useActiveSet } from './tips-host/useActiveSet.ts';

export default function TipsHost() {
  const { active, close, advance, turnOff, explainDagboard } = useActiveSet();

  if (!active?.saved) return null;
  const tip = active.tips[active.index]!;
  return (
    <TipPopover
      key={active.set}
      set={active.set}
      tip={tip}
      hasNext={active.tips.some(
        (other, i) =>
          i > active.index &&
          canShow(other, DIALOG_TIP_SETS.includes(active.set))
      )}
      onNext={advance}
      onClose={close}
      onAnchorGone={advance}
      onOff={() => {
        close();
        turnOff().catch((error) =>
          console.error('failed to turn the tips off', error)
        );
      }}
      onExplain={() => {
        close();
        explainDagboard?.();
      }}
    />
  );
}

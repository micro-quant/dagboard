// The tips host's state: which set shows and at which tip, the page's set that waits under a
// dialog, and the effects that start, hold, bring back and close a set.
import { useCallback, useEffect, useState } from 'react';

import {
  useAssistantReady,
  useHasAssistant,
} from '../../ai-assistant/hooks/useAskAssistant.ts';
import { useShellSlots } from '../../layouts/main-layout/ShellSlots.tsx';
import { useUserSettings } from '../../user-settings/hooks/useUserSettings.ts';
import { canShow, dialogOpen } from '../anchors.ts';
import { DIALOG_TIP_SETS } from '../tip-set-ids.ts';
import { TIP_SETS, tipsOf, type Tip, type TipSetId } from '../tip-sets.ts';
import { useFirstAppShows } from '../useFirstAppStore.ts';
import { POLL_MS } from '../useTipPlacement.ts';
import { useMarkTipsSeen, useTurnTipsOff } from '../useTipsSaver.ts';
import { useTipsStore } from '../useTipsStore.ts';

interface ActiveSet {
  set: TipSetId;
  tips: Tip[];
  index: number;
  /** Saved as seen, or failed to be: it shows only then. */
  saved: boolean;
}

/**
 * The set that shows, with its handlers, and what the popover's "Don't show tips" and
 * "Explain this dagboard" call.
 */
export function useActiveSet() {
  // ** global state ** //
  const { tips: editionTips } = useShellSlots();
  const { data: settings } = useUserSettings();
  const requests = useTipsStore((state) => state.requests);
  const shown = useTipsStore((state) => state.shown);
  const markShown = useTipsStore((state) => state.markShown);
  const explainDagboard = useTipsStore((state) => state.explainDagboard);
  const ready = useAssistantReady();
  const hasAssistant = useHasAssistant();
  const markSeen = useMarkTipsSeen();
  const turnOff = useTurnTipsOff();
  const guided = useFirstAppShows();

  // ** local state ** //
  const [active, setActive] = useState<ActiveSet | null>(null);
  // A page's set that gave way to a dialog, which comes back once no dialog is open
  const [held, setHeld] = useState<ActiveSet | null>(null);
  const [underDialog, setUnderDialog] = useState(dialogOpen);

  // ** local vars ** //
  const off = settings?.tipsOff === true;
  // The set to show next: none until the settings say which the user has seen, or while the
  // first-app tutorial shows
  const next =
    settings && !off && !guided
      ? TIP_SETS.find(
          (set) =>
            (requests[set] ?? 0) > 0 &&
            !settings.seenTips?.includes(set) &&
            !shown.includes(set)
        )
      : undefined;
  const explains = hasAssistant && ready && explainDagboard !== undefined;
  const nextIsDialogs = next !== undefined && DIALOG_TIP_SETS.includes(next);
  const pageShows =
    held !== null || (active !== null && !DIALOG_TIP_SETS.includes(active.set));

  // ** effects ** //
  // Whether a dialog is open, while a page's set shows or waits
  useEffect(() => {
    if (!pageShows) return;
    const check = () => setUnderDialog(dialogOpen());
    check();
    const timer = setInterval(check, POLL_MS);
    return () => clearInterval(timer);
  }, [pageShows]);

  // A set closes when its trigger lets go, as when the user leaves its page or mode, and every set
  // with "Don't show tips", from another tab too, or as the first-app tutorial starts. A page's set
  // waits while a dialog is open, or a dialog's set is to show, since the dialog covers it
  useEffect(() => {
    if (!active) return;
    if (off || guided || !requests[active.set]) setActive(null);
    else if (!DIALOG_TIP_SETS.includes(active.set) && (underDialog || nextIsDialogs)) {
      setHeld(active);
      setActive(null);
    }
  }, [active, nextIsDialogs, underDialog, off, guided, requests]);

  // The page's set that waits comes back at the tip where it stopped, or the next one on screen,
  // once no dialog is open, unless its trigger let go meanwhile
  useEffect(() => {
    if (!held) return;
    if (off || guided || !requests[held.set]) {
      setHeld(null);
      return;
    }
    if (active || underDialog || nextIsDialogs) return;
    const index = held.tips.findIndex(
      (tip, i) => i >= held.index && canShow(tip)
    );
    setHeld(null);
    if (index !== -1) setActive({ ...held, index });
  }, [held, active, underDialog, nextIsDialogs, off, guided, requests]);

  useEffect(() => {
    if (active || next === undefined || (held && !nextIsDialogs)) return;
    const tips = tipsOf(next, editionTips, explains);
    const onTop = DIALOG_TIP_SETS.includes(next);
    const start = () => {
      // A page's set doesn't start under a dialog
      if (!onTop && dialogOpen()) return false;
      const index = tips.findIndex((tip) => canShow(tip, onTop));
      if (index === -1) return false;
      if (!onTop) setUnderDialog(false);
      setActive({ set: next, tips, index, saved: false });
      markShown(next);
      const saved = (current: ActiveSet | null) =>
        current?.set === next ? { ...current, saved: true } : current;
      markSeen(next)
        .catch((error) => console.error('failed to save the tips seen', error))
        .finally(() => {
          setActive(saved);
          setHeld(saved);
        });
      return true;
    };
    // Not at once: a trigger that lets go as the page settles, as a new dagboard's view does when
    // it opens in edit mode, shows nothing
    const timer = setInterval(() => {
      if (start()) clearInterval(timer);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [active, held, next, nextIsDialogs, editionTips, explains, markShown, markSeen]);

  // ** handlers ** //
  const close = useCallback(() => setActive(null), []);

  // On to the next tip whose anchor is on screen, or the end of the set
  const advance = useCallback(
    () =>
      setActive((current) => {
        if (!current) return current;
        const index = current.tips.findIndex(
          (tip, i) =>
            i > current.index &&
            canShow(tip, DIALOG_TIP_SETS.includes(current.set))
        );
        return index === -1 ? null : { ...current, index };
      }),
    []
  );

  return { active, close, advance, turnOff, explainDagboard };
}

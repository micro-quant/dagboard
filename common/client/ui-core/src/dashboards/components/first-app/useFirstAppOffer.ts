import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';
import { useEffect } from 'react';

import { FIRST_APP } from '../../../core/tips/first-app.ts';
import {
  dagboardKey,
  useFirstAppStore,
} from '../../../core/tips/useFirstAppStore.ts';
import { useMarkTipsSeen } from '../../../core/tips/useTipsSaver.ts';
import { useUserSettings } from '../../../core/user-settings/hooks/useUserSettings.ts';
import { useDagboardContext } from '../../providers/DagboardProvider/DagboardProvider.tsx';
import { focusNextPopover } from './usePopoverFocus.ts';

/**
 * Offers the tutorial on this dagboard once it's due, and says whether it's on this one: on a new,
 * empty dagboard that's not view-only, once the user settings say the user hasn't seen it and the
 * tips aren't off, or at once as Learn more asks, after discarding the draft the user agreed to
 * leave.
 */
export function useFirstAppOffer(viewOnly: boolean): boolean {
  // ** global state ** //
  const org = useDagboardContext((s) => s.dashboard.org);
  const bucket = useDagboardContext((s) => s.dashboard.bucket);
  const id = useDagboardContext((s) => s.dashboard.id);
  const empty = useDagboardContext(
    (s) => Object.keys(s.nodesById).length === 0
  );
  const changed = useDagboardContext((s) => s.changeCount > 0);
  const discardChanges = useDagboardContext((s) => s.discardChanges);
  const { data: settings } = useUserSettings();
  const status = useFirstAppStore((s) => s.status);
  const on = useFirstAppStore((s) => s.dagboard);
  const asked = useFirstAppStore((s) => s.asked);
  const offered = useFirstAppStore((s) => s.offered);
  const offer = useFirstAppStore((s) => s.offer);
  const markSeen = useMarkTipsSeen();

  // ** local vars ** //
  const key = dagboardKey(org, bucket, id);
  const asks = !viewOnly && id === NEW_PAGE_ID && status === 'idle';
  // Asked from Learn more on this new dagboard's own page, which the navigation keeps, with the
  // draft that the user agreed to discard: it goes first, so the tutorial starts on an empty one
  const discards = asks && asked && changed;
  const due =
    asks &&
    !discards &&
    settings !== undefined &&
    (asked ||
      (empty &&
        !offered &&
        !settings.tipsOff &&
        !settings.seenTips?.includes(FIRST_APP)));

  // ** effects ** //
  useEffect(() => {
    if (discards) discardChanges();
  }, [discards, discardChanges]);

  // Saved as seen as it's offered, so a reload doesn't offer it again. Asked for, its first step's
  // card takes the focus, as Start gives it
  useEffect(() => {
    if (!due) return;
    if (asked) focusNextPopover();
    offer(key);
    markSeen(FIRST_APP).catch((error) =>
      console.error('failed to save the first-app tutorial seen', error)
    );
  }, [due, asked, key, offer, markSeen]);

  return !viewOnly && status !== 'idle' && on === key;
}

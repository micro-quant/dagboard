// The subscriber's AI credits, as the credit packs read them from the account service: once as
// the packs open, and back from a pack's checkout, again and again for a short while, until the
// pack's credits show, since the account service adds them only once Stripe's webhook has
// reached it. The assistant then reads the credits again.
import type { AssistantCredits } from '@microquant/api-core';
import { useEffect, useState } from 'react';
import { refreshAssistantCredits } from './access.ts';
import type { AccountConfig } from './config.ts';
import { RETURN_POLL } from './plan-polling.ts';
import { creditsFor, forgetCheckout } from './subscribe.ts';
import type { Session } from './types.ts';

/** The credits as read so far, and what the packs show in their place. */
interface CreditsPolling {
  /** The credits, once the account service has answered. */
  credits?: AssistantCredits;
  /** Whether the return from a pack's checkout is still waiting for its credits. */
  waiting: boolean;
  /** Whether the return from a pack's checkout gave up before its credits showed. */
  late: boolean;
}

/**
 * Reads the subscriber's AI credits for the packs. It starts as the packs mount, and starts over
 * when `config`, `session` or `returning` change. It asks once, and then:
 * - back from a pack's checkout, it asks again every `RETURN_POLL.everyMs` while the banked
 *   credits aren't above `returning.banked`, those before the checkout, until `RETURN_POLL.forMs`
 *   after the first read started, and then it's late. Without `returning.banked`, the first read
 *   has the pack's credits;
 * - a read that fails stops it, with the credits as they were: the packs show without them.
 * Back from a pack's checkout, once it stops it's no longer waiting, the checkout is forgotten and
 * the assistant reads the credits again. The packs' unmount stops it too, with no state set after.
 */
export function useCreditsPolling(config: AccountConfig, session: Session, returning?: { banked?: number }): CreditsPolling {
  const [credits, setCredits] = useState<AssistantCredits>();
  const [waiting, setWaiting] = useState(returning !== undefined);
  const [late, setLate] = useState(false);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const until = Date.now() + RETURN_POLL.forMs;
    // Without the credits before the checkout, the first read has them
    const added = (got: AssistantCredits) => returning?.banked === undefined || (got.banked ?? 0) > returning.banked;
    const ask = async () => {
      try {
        const got = await creditsFor(config, session);
        if (!live) return;
        setCredits(got);
        if (returning !== undefined && !added(got)) {
          if (Date.now() < until) {
            timer = setTimeout(() => void ask(), RETURN_POLL.everyMs);
            return;
          }
          setLate(true);
        }
      } catch {
        // Credits it can't read now: the packs show without them
        if (!live) return;
      }
      if (returning !== undefined) {
        setWaiting(false);
        forgetCheckout();
        void refreshAssistantCredits();
      }
    };
    void ask();
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // Once, for this subscriber
  }, [config, session, returning]);

  return { credits, waiting, late };
}

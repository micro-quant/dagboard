// The subscriber's plan, as the plan panel reads it from the account service: once as the panel
// opens, and back from a plan's checkout, again and again for a short while, until the plan
// Stripe sold shows, since the account service has it only once Stripe's webhook has reached it.
import type { BillingPlan } from '@microquant/api-core/billing';
import { useEffect, useState } from 'react';
import { messageOf } from '../errors.ts';
import type { AccountConfig } from './config.ts';
import { inUse } from './pack-text.tsx';
import { billingFor, billingOff, forgetCheckout, type CheckoutUnderWay } from './subscribe.ts';
import type { Session } from './types.ts';

/** How often, and how long, a return from Checkout asks again for the plan, or a pack's credits. */
export const RETURN_POLL = { everyMs: 2000, forMs: 30_000 };

/** Whether `plan` is one bought through Stripe that's in use or suspended: what a checkout makes. */
export const bought = (plan: BillingPlan) => plan.source === 'STRIPE' && plan.state !== 'CANCELLED';

/** The plan as read so far, and what the panel shows in its place. */
interface PlanPolling {
  /** The plan, once the account service has answered. */
  plan?: BillingPlan;
  /** Whether the return from a plan's checkout is still waiting for the plan. */
  waiting: boolean;
  /** Whether billing is off: the account service has no billing route, so nothing shows. */
  off: boolean;
  /** Why the last read failed, or what the panel set itself; a read that answers clears it. */
  error?: string;
  setError: (error: string | undefined) => void;
}

/**
 * Reads the subscriber's plan for the panel. It starts as the panel mounts, and starts over when
 * `config`, `session` or `returning` change. It asks once, and then:
 * - back from a plan's checkout, it asks again every `RETURN_POLL.everyMs` while the plan isn't
 *   one bought through Stripe, until `RETURN_POLL.forMs` after the first read started;
 * - back from a pack's checkout, it forgets the checkout when the plan isn't in use, since the
 *   packs wait beside a plan in use only;
 * - it stops at the first read that fails: billing off, or the error's message.
 * Once it stops, it's no longer waiting, and a plan's checkout is forgotten. The panel's unmount
 * stops it too, with no state set after.
 */
export function usePlanPolling(config: AccountConfig, session: Session, returning?: CheckoutUnderWay): PlanPolling {
  const [plan, setPlan] = useState<BillingPlan>();
  const [waiting, setWaiting] = useState(returning?.kind === 'plan');
  const [error, setError] = useState<string>();
  const [off, setOff] = useState(false);

  useEffect(() => {
    const billing = billingFor(config, session);
    const planReturn = returning?.kind === 'plan';
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const until = Date.now() + RETURN_POLL.forMs;
    /** Whether to ask again after `got`: a plan's return that hasn't seen the plan bought, in time. */
    const again = (got: BillingPlan) => planReturn && !bought(got) && Date.now() < until;
    const ask = async () => {
      try {
        const got = await billing.plan();
        if (!live) return;
        setPlan(got);
        setError(undefined);
        // A pack's return with no plan in use has no packs to wait in
        if (returning?.kind === 'pack' && !inUse(got)) forgetCheckout();
        if (again(got)) {
          timer = setTimeout(() => void ask(), RETURN_POLL.everyMs);
          return;
        }
      } catch (problem) {
        if (!live) return;
        if (billingOff(problem)) setOff(true);
        else setError(messageOf(problem));
      }
      setWaiting(false);
      if (planReturn) forgetCheckout();
    };
    void ask();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [config, session, returning]);

  return { plan, waiting, off, error, setError };
}

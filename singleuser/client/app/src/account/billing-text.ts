// What the account pages show of a subscriber's plan, in the chosen language: its name, its status
// and a day. The calls and their answers' shapes are the paid side's, from #paid (paid-slots.ts).
import { formatsOr, t } from '@microquant/model/core/i18n/locale';
import type { BillingPlan } from '../paid-slots.ts';

/** What a page shows of a plan. */
export interface PlanStatus {
  /** The plan's name, such as Pro, or Free for none. */
  name: string;
  state: 'Active' | 'Suspended' | 'Ended';
  /** When it renews or ends, such as "Renews on 22 November 2026", for a plan with a period that hasn't ended. */
  period?: string;
  /** Whether it was bought through Stripe, so Stripe's billing portal manages it. */
  stripe: boolean;
  /** Whether a subscription through Stripe can be bought: there's none bought anywhere, or it ended. */
  subscribe: boolean;
}

/** A plan's name as a page shows it: `pro` becomes Pro, and none Free. */
export function planName(plan: string | undefined): string {
  const id = plan?.trim() || 'free';
  return id === 'free' ? t('Free') : id[0]!.toUpperCase() + id.slice(1);
}

/** A day as a page shows it, such as 22 November 2026, in UTC, as Stripe bills, in the chosen formats once there are. */
export function dayText(time: string): string {
  return new Date(time).toLocaleDateString(formatsOr('en-GB'), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** What a page shows of `plan`. */
export function planStatus(plan: BillingPlan): PlanStatus {
  const state = plan.state === 'SUSPENDED' ? 'Suspended' : plan.state === 'CANCELLED' ? 'Ended' : 'Active';
  const source = plan.source ?? 'SOURCE_UNSPECIFIED';
  const period =
    plan.periodEnd && state !== 'Ended'
      ? plan.endsAtPeriodEnd
        ? t('Ends on {day}', { day: dayText(plan.periodEnd) })
        : t('Renews on {day}', { day: dayText(plan.periodEnd) })
      : undefined;
  return {
    name: source === 'SOURCE_UNSPECIFIED' ? t('Free') : planName(plan.plan),
    state,
    ...(period !== undefined && { period }),
    stripe: source === 'STRIPE',
    subscribe: source === 'SOURCE_UNSPECIFIED' || state === 'Ended',
  };
}

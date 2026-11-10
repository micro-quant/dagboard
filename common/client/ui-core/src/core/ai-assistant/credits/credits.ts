import type { AssistantCredits } from '@microquant/api-core';
import {
  microcredits,
  NO_CARD,
  type CreditsCard,
  type TokenRates,
} from '@microquant/contracts/credits';
import { formatsOr, t } from '@microquant/model/core/i18n/locale';

/**
 * The tokens of a typical question, for the estimate per message that the model picker shows: the
 * assistant's instructions and tools, the page and the conversation in, and an answer out. A
 * question that makes a dagboard takes several calls, and costs more.
 */
export const TYPICAL_QUESTION = { input: 12_000, output: 800 } as const;

/** A model that the plan offers, as the picker lists it. */
export interface PlanModel {
  /** Its id on the rate card, which `ask` takes. */
  id: string;
  title: string;
  /** Credits per million tokens of each kind. */
  rates: TokenRates;
  /** What a typical question costs, in credits. */
  perMessage: number;
}

/**
 * The rate card's models that `plan` includes, in the card's order: the first answers when none is
 * picked. The card is the edition's, from its shell slots, and without one no plan offers a model.
 */
export function planModels(
  plan: string,
  card: CreditsCard = NO_CARD
): PlanModel[] {
  return card.models
    .filter((model) => model.plans.includes(plan))
    .map((model) => {
      const rates = model.credits_per_million;
      return {
        id: model.id,
        title: model.title,
        rates,
        perMessage: microcredits(rates, TYPICAL_QUESTION) / 1e6,
      };
    });
}

/**
 * Credits as the panel shows them: whole from 10, with one decimal below, and a cost too small to
 * show as under 0.1.
 */
export function formatCredits(credits: number): string {
  if (credits > 0 && credits < 0.05) return t('under 0.1');
  const shown =
    Math.abs(credits) < 10
      ? Math.round(credits * 10) / 10
      : Math.round(credits);
  return shown.toLocaleString(formatsOr('en-GB'), {
    maximumFractionDigits: 1,
  });
}

/** "1 credit" or "2.5 credits". */
export function creditsText(credits: number): string {
  const shown = formatCredits(credits);
  return t('{count, plural, =1 {{shown} credit} other {{shown} credits}}', {
    count: shown === '1' ? 1 : 2,
    shown,
  });
}

/**
 * What the balance is made of, where the edition keeps banked credits apart, such as "80 monthly ·
 * 20 banked": the period's credits left, and the ones from one-off packs. None while they're
 * unlimited or not split.
 */
export function creditsDetail(credits: AssistantCredits): string | undefined {
  if (credits.unlimited || credits.banked === undefined) return undefined;
  const monthly = Math.max(credits.balance - credits.banked, 0);
  return t('{monthly} monthly · {banked} banked', {
    monthly: formatCredits(monthly),
    banked: formatCredits(credits.banked),
  });
}

/** Whose managed AI credits they are: the org's, by default, or the user's own. */
export type CreditsOwner = 'org' | 'user';

/** That the `owner`'s AI credits have run out. */
export function creditsRanOutText(owner: CreditsOwner = 'org'): string {
  return t(
    '{owner, select, user {Your AI credits have run out.} other {Your org’s AI credits have run out.}}',
    { owner }
  );
}

/**
 * The note under the balance, if any: that the `owner`'s credits have run out, or that less than a
 * tenth of the period's allowance is left.
 */
export function creditsNote(
  credits: AssistantCredits,
  owner: CreditsOwner = 'org'
): string | undefined {
  if (credits.unlimited) return undefined;
  if (!credits.available) return creditsRanOutText(owner);
  return credits.allowance > 0 && credits.balance < credits.allowance / 10
    ? t('Less than a tenth of this month’s AI credits is left.')
    : undefined;
}

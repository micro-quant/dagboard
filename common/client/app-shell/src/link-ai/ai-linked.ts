// Whether an AI is set up, and how, from the key's status and the credits: the rule that picks the
// source that answers, and the labels that Settings says them by.
import type { AssistantCredits, AssistantKeyStatus } from '@microquant/api-core';
import { aiModelLabel, type AiVendor } from '@microquant/contracts/assistant';
import type { CreditsCard } from '@microquant/contracts/credits';
import { t } from '@microquant/model/core/i18n/locale';
import { creditsText, planModels, type PlanModel } from '@microquant/ui-core/core/ai-assistant/credits/credits.ts';

/**
 * Whether an AI is set up, and how: by the user's own key, by a subscriber's AI credits, or by the
 * edition, whose backend keeps no key, such as studio's, where the org's AI engine answers.
 */
export type AiLinked =
  | { linked: false }
  | {
      linked: true;
      way: 'key';
      vendor: AiVendor;
      model: string;
      /** What's in use, as Settings says it: "Claude Opus 5.5 · Own key". */
      label: string;
    }
  | {
      linked: true;
      way: 'credits';
      /** The model that answers, by its id on the rate card, if the plan offers one. */
      model?: string;
      /** As Settings says it: "Claude Sonnet 5.5 · AI credits · 100 left". */
      label: string;
    }
  | { linked: true; way: 'edition'; label: string };

/** The edition's own AI, for a backend that keeps no key. */
export const editionLinked = (): AiLinked => ({ linked: true, way: 'edition', label: t('The assistant’s own AI') });

/** Whether the credits can answer, by the edition's rate `card`: some are left, or the plan offers a model. */
export const creditsUsable = (credits: AssistantCredits, card?: CreditsCard) => credits.available || planModels(credits.plan, card).length > 0;

/** The model the credits answer with, on the rate `card`: the one chosen, if the plan offers it, else the plan's first. */
export function creditsModelOf(plan: string, chosen: string | undefined, card?: CreditsCard): PlanModel | undefined {
  const models = planModels(plan, card);
  return models.find(({ id }) => id === chosen) ?? models[0];
}

/**
 * The AI that answers, for a backend that keeps a key: undefined until the status is read. The
 * source chosen answers, or without a choice, the key once it's set; the credits once they can
 * answer, or once chosen; else the key. The credits' models are the plan's on the edition's rate
 * `card`.
 */
export function aiLinkedBy(status: AssistantKeyStatus | undefined, credits: AssistantCredits | null | undefined, card?: CreditsCard): AiLinked | undefined {
  if (status === undefined) return undefined;
  if (status.set && status.source !== 'credits') return linkedByKey(status);
  if (credits === undefined) return undefined;
  // Chosen with a key set, credits that can't answer stay in use, and the panel offers the key
  if (credits !== null && (creditsUsable(credits, card) || status.set)) return linkedByCredits(credits, status.creditsModel, card);
  return status.set ? linkedByKey(status) : { linked: false };
}

function linkedByKey({ vendor, model }: AssistantKeyStatus): AiLinked {
  return { linked: true, way: 'key', vendor, model, label: t('{model} · Own key', { model: aiModelLabel(vendor, model) }) };
}

function linkedByCredits({ plan, unlimited, balance }: AssistantCredits, chosen: string | undefined, card: CreditsCard | undefined): AiLinked {
  const model = creditsModelOf(plan, chosen, card);
  const left = unlimited ? t('Unlimited') : t('{credits} left', { credits: creditsText(Math.max(balance, 0)) });
  return {
    linked: true, way: 'credits', ...(model && { model: model.id }),
    label: [model?.title, t('AI credits'), left].filter(Boolean).join(' · '),
  };
}

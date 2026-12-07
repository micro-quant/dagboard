// What the AI's form shows, from the saved status and what the user has picked in it, and what
// its Save sends. A choice the user hasn't touched shows the saved one.
import type { AiSource, AssistantCredits, AssistantKeyStatus, AssistantKeyUpdate } from '@microquant/api-core';
import { AI_PROVIDERS, type AiProvider, type AiVendor } from '@microquant/contracts/assistant';
import type { CreditsCard } from '@microquant/contracts/credits';
import { planModels, type PlanModel } from '@microquant/ui-core/core/ai-assistant/credits/credits.ts';
import { creditsModelOf, creditsUsable, type AiLinked } from './ai-linked.ts';

/** What the user picked in the form: undefined, or the empty key, for what they haven't touched. */
export interface FormPicks {
  source?: AiSource;
  vendor?: AiVendor;
  keyModel?: string;
  creditsModel?: string;
  /** The key typed, which is never the saved one. */
  key: string;
  remember?: boolean;
  spendLimit?: number;
}

/** What the form shows. */
interface ShownForm {
  source: AiSource;
  /** Whether the credits are the source shown, so the model is theirs. */
  onCredits: boolean;
  vendor: AiVendor;
  provider: AiProvider;
  keyModel: string;
  /** The key's models to pick from: the provider's, and a saved one it doesn't list. */
  keyModels: { value: string; label: string }[];
  remember: boolean;
  /** The most a conversion may spend with the key, in US dollars: undefined where the backend has no limit. */
  spendLimit?: number;
  /** Whether a key is set for the provider shown. */
  keySet: boolean;
  /** The credits' models to pick from: the plan's. */
  plan: PlanModel[];
  creditsModel?: PlanModel;
  /** Whether Save can link the AI shown. */
  ready: boolean;
}

/** What the form shows, for the saved status, the AI in use, the account's credits and the user's picks. */
export function shownForm({ status, linked, credits, offersCredits, picks, card }: {
  status: AssistantKeyStatus;
  linked: AiLinked | undefined;
  credits: AssistantCredits | null | undefined;
  /** Whether the build has AI credits: without them, the key is the one source. */
  offersCredits: boolean;
  picks: FormPicks;
  /** The edition's rate card, whose models the credits answer with. Without it, the plan offers none. */
  card?: CreditsCard;
}): ShownForm {
  // Until the user picks one, the source in use, as In use says it; with none, the key, since the
  // credits can't answer then; and the saved choice only until the status of both is read
  const inUse = linked?.linked && linked.way !== 'edition' ? linked.way : undefined;
  const source: AiSource = offersCredits ? picks.source ?? inUse ?? (linked === undefined ? status.source ?? 'key' : 'key') : 'key';
  const vendor = picks.vendor ?? status.vendor;
  const provider = AI_PROVIDERS[vendor];
  const keyModel = picks.keyModel ?? (vendor === status.vendor ? status.model : provider.models[0]!.id);
  const remember = picks.remember ?? status.remember;
  const spendLimit = picks.spendLimit ?? status.spendLimit;
  // The key set is the saved provider's: another provider needs its own, which replaces it
  const keySet = status.set && vendor === status.vendor;
  const keyModels = provider.models.map(({ id, label }) => ({ value: id, label }));
  // A model the user saved that the list doesn't have, shown by its id
  if (!keyModels.some(({ value }) => value === keyModel)) {
    keyModels.push({ value: keyModel, label: keyModel });
  }
  const plan = credits ? planModels(credits.plan, card) : [];
  const creditsModel = credits ? creditsModelOf(credits.plan, picks.creditsModel ?? status.creditsModel, card) : undefined;
  const onCredits = source === 'credits';
  const ready = onCredits ? credits != null && creditsUsable(credits, card) : keySet || picks.key.trim() !== '';
  return { source, onCredits, vendor, provider, keyModel, keyModels, remember, ...(spendLimit !== undefined && { spendLimit }), keySet, plan, creditsModel, ready };
}

/** What Save sends for the form shown and the key typed. */
export function settingsToSave(shown: ShownForm, key: string, offersCredits: boolean): AssistantKeyUpdate {
  const typed = key.trim() !== '';
  return {
    ...(typed && { key }),
    ...(offersCredits && { source: shown.source }),
    // The key's provider, model, Remember and spend limit go with the key alone: saving the credits
    // after only looking at another provider would drop the saved key, which is the saved one's
    ...((!shown.onCredits || typed) && {
      vendor: shown.vendor, model: shown.keyModel, remember: shown.remember, ...(shown.spendLimit !== undefined && { spendLimit: shown.spendLimit }),
    }),
    ...(shown.onCredits && shown.creditsModel && { creditsModel: shown.creditsModel.id }),
  };
}

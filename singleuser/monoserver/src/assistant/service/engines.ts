// The engine for each call: the vendor's, with the user's own key, or the subscriber's managed
// one, from the credentials the call's metadata carries.

import {
  AI_KEY_METADATA, AI_MODEL_METADATA, AI_PROVIDERS, AI_VENDOR_METADATA, AI_VENDORS, DEFAULT_AI_MODELS, DEFAULT_AI_VENDOR, type AiPrice, type AiVendor,
} from '@microquant/contracts/assistant';
import { AI_ACCOUNT_SERVICE_METADATA, AI_ACCOUNT_TOKEN_METADATA } from '@microquant/contracts/managed-ai';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { AnthropicEngine } from '../anthropic.ts';
import type { EngineCredentials, EngineFactory } from '../engine.ts';
import { keyMissing } from '../errors.ts';
import { GeminiEngine } from '../gemini.ts';
import { ManagedEngine } from '../managed.ts';
import { ChatCompletionsEngine, OPENAI_COMPLETIONS_URL, XAI_COMPLETIONS_URL, XAI_REASONING_EFFORT_MODELS } from '../openai.ts';

/** The engines for the vendors the assistant supports, fetching with `fetcher`. Default: the global fetch. */
export function vendorEngines(fetcher: typeof fetch = (input, init) => globalThis.fetch(input, init)): EngineFactory {
  return (credentials) => {
    if ('managed' in credentials) {
      const { managed: { service, token }, model } = credentials;
      return new ManagedEngine({ service, token, model, fetch: fetcher });
    }
    const { vendor, model, key } = credentials;
    switch (vendor) {
      case 'anthropic':
        return new AnthropicEngine({ key, model, fetch: fetcher });
      case 'openai':
        return new ChatCompletionsEngine({ url: OPENAI_COMPLETIONS_URL, key, model, fetch: fetcher, reasoningEffort: true });
      case 'gemini':
        return new GeminiEngine({ key, model, fetch: fetcher });
      case 'xai':
        return new ChatCompletionsEngine({
          url: XAI_COMPLETIONS_URL, key, model, fetch: fetcher, reasoningEffort: XAI_REASONING_EFFORT_MODELS.includes(model),
        });
    }
  };
}

/**
 * The vendor, model and key a keyed call carries, or else the subscriber's sign-in for their managed
 * AI: FAILED_PRECONDITION, with AI_KEY_MISSING, with neither. The user's own key comes
 * first, so it's never charged.
 */
export function credentialsOf(metadata: Record<string, string>): EngineCredentials {
  const key = metadata[AI_KEY_METADATA] ?? '';
  const token = metadata[AI_ACCOUNT_TOKEN_METADATA] ?? '';
  const service = metadata[AI_ACCOUNT_SERVICE_METADATA] ?? '';
  if (key === '' && token !== '' && service !== '') {
    const model = metadata[AI_MODEL_METADATA] ?? '';
    return { managed: { service, token }, ...(model === '' ? {} : { model }) };
  }
  if (key === '') {
    throw keyMissing();
  }
  const vendor = (metadata[AI_VENDOR_METADATA] || DEFAULT_AI_VENDOR) as AiVendor;
  if (!AI_VENDORS.includes(vendor)) {
    throw new RpcError(Code.INVALID_ARGUMENT, `The assistant doesn't support the AI vendor ${vendor}`);
  }
  return { vendor, model: metadata[AI_MODEL_METADATA] || DEFAULT_AI_MODELS[vendor], key };
}

/**
 * The model of the everyday calls with an Anthropic key whose own model costs more: the chat,
 * Suggest Code, and a conversion's specialists, which write and check its bricks. They make most
 * of the calls, and answer as well on it, while the user's model plans a conversion and builds and
 * checks its dagboard.
 */
export const EVERYDAY_MODEL = 'claude-sonnet-5-5';

/**
 * The credentials of the everyday calls, with their model's prices, for a key of Anthropic's whose
 * model is listed with dearer output than EVERYDAY_MODEL; none for any other, whose every call
 * goes to the user's model.
 */
export function everydayCredentials(credentials: EngineCredentials): { credentials: EngineCredentials; price: AiPrice } | undefined {
  if ('managed' in credentials || credentials.vendor !== 'anthropic') {
    return undefined;
  }
  const { models } = AI_PROVIDERS.anthropic;
  const own = models.find(({ id }) => id === credentials.model)?.price;
  const price = models.find(({ id }) => id === EVERYDAY_MODEL)?.price;
  return own === undefined || price === undefined || own.output <= price.output ? undefined : { credentials: { ...credentials, model: EVERYDAY_MODEL }, price };
}

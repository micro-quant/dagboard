import { describe, expect, it } from 'vitest';
import {
  AI_API_ORIGINS, AI_PROVIDERS, AI_SPEND_LIMIT_METADATA, AI_VENDOR_NAMES, AI_VENDORS, aiModelLabel, aiModelPrice, costOf, DEFAULT_AI_MODELS, DEFAULT_AI_VENDOR,
  DEFAULT_SPEND_LIMIT, MAX_SPEND_LIMIT, MIN_SPEND_LIMIT, spendLimitOf, UNKNOWN_MODEL_PRICE, withLinkBrickKind,
} from '../src/assistant.ts';

describe('the providers the Link AI dialog lists', () => {
  it('are Anthropic, OpenAI, Gemini and Grok, with Anthropic and Claude Opus 5.5 the default, as the assistant ran before the list', () => {
    expect(AI_VENDORS).toEqual(['anthropic', 'openai', 'gemini', 'xai']);
    expect(DEFAULT_AI_VENDOR).toBe('anthropic');
    expect(AI_PROVIDERS.anthropic).toEqual({
      label: 'Anthropic',
      console: 'https://platform.claude.com/settings/keys',
      keyPrefix: 'sk-ant-',
      api: 'https://api.anthropic.com',
      models: [
        { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', price: { input: 4, cacheRead: 0.2, cacheWrite: 5, output: 20 } },
        { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', price: { input: 2, cacheRead: 0.1, cacheWrite: 2.5, output: 10 } },
        { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', price: { input: 0.1, cacheRead: 0.01, cacheWrite: 0.125, output: 0.5 } },
      ],
    });
    expect(DEFAULT_AI_MODELS).toEqual({ anthropic: 'claude-opus-5-5', openai: 'gpt-5.5', gemini: 'gemini-3.1-pro-preview', xai: 'grok-4.5' });
    expect(AI_VENDOR_NAMES).toEqual({ anthropic: 'Anthropic', openai: 'OpenAI', gemini: 'Google Gemini', xai: 'xAI Grok' });
    expect(AI_API_ORIGINS).toEqual(['https://api.anthropic.com', 'https://api.openai.com', 'https://generativelanguage.googleapis.com', 'https://api.x.ai']);
  });

  it('price a model by its list prices, and a model without them at the dearest rates, so that a spend limit stops it early', () => {
    const opus = aiModelPrice('anthropic', 'claude-opus-5-5');
    expect(costOf({ input: 1_000_000, cacheRead: 1_000_000, cacheWrite: 1_000_000, output: 1_000_000 }, opus)).toBeCloseTo(4 + 0.2 + 5 + 20);
    expect(aiModelPrice('anthropic', 'claude-unknown')).toBe(UNKNOWN_MODEL_PRICE);
    expect(aiModelPrice('xai', 'grok-4.5')).toBe(UNKNOWN_MODEL_PRICE);
    for (const vendor of AI_VENDORS) {
      for (const { id, price } of AI_PROVIDERS[vendor].models) {
        expect(price?.input ?? 0, id).toBeLessThanOrEqual(UNKNOWN_MODEL_PRICE.input);
        expect(price?.output ?? 0, id).toBeLessThanOrEqual(UNKNOWN_MODEL_PRICE.output);
      }
    }
  });

  it("price GPT-5.4 mini at OpenAI's list prices, with no charge for cache writes", () => {
    expect(aiModelPrice('openai', 'gpt-5.4-mini')).toEqual({ input: 0.75, cacheRead: 0.075, cacheWrite: 0, output: 4.5 });
    const mini = AI_PROVIDERS.openai.models.find(({ id }) => id === 'gpt-5.4-mini');
    expect(mini?.price).toEqual({ input: 0.75, cacheRead: 0.075, cacheWrite: 0, output: 4.5 });
  });

  it("cost GPT-5.4 mini's usage at its list prices, per million tokens of each kind", () => {
    const mini = aiModelPrice('openai', 'gpt-5.4-mini');
    const none = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
    expect(costOf({ ...none, input: 1_000_000 }, mini)).toBeCloseTo(0.75, 10);
    expect(costOf({ ...none, output: 1_000_000 }, mini)).toBeCloseTo(4.5, 10);
    expect(costOf({ ...none, cacheRead: 1_000_000 }, mini)).toBeCloseTo(0.075, 10);
    expect(costOf({ ...none, cacheWrite: 1_000_000 }, mini)).toBe(0);
    // 0.2 × 0.75 + 0.8 × 0.075 + 0.05 × 4.5
    expect(costOf({ input: 200_000, cacheRead: 800_000, cacheWrite: 0, output: 50_000 }, mini)).toBeCloseTo(0.435, 10);
  });

  it("keep every other model's prices, and leave the models without list prices unpriced", () => {
    const prices = Object.fromEntries(AI_VENDORS.flatMap((vendor) => AI_PROVIDERS[vendor].models.map(({ id, price }) => [id, price])));
    expect(prices).toStrictEqual({
      'claude-opus-5-5': { input: 4, cacheRead: 0.2, cacheWrite: 5, output: 20 },
      'claude-sonnet-5-5': { input: 2, cacheRead: 0.1, cacheWrite: 2.5, output: 10 },
      'claude-haiku-5-5': { input: 0.1, cacheRead: 0.01, cacheWrite: 0.125, output: 0.5 },
      'gpt-5.5': { input: 5, cacheRead: 0.5, cacheWrite: 0, output: 30 },
      'gpt-5.4-mini': { input: 0.75, cacheRead: 0.075, cacheWrite: 0, output: 4.5 },
      'gemini-3.1-pro-preview': { input: 2, cacheRead: 0.2, cacheWrite: 0, output: 12 },
      'gemini-3-flash-preview': undefined,
      'grok-4.5': undefined,
      'grok-4.3': { input: 1.25, cacheRead: 0.2, cacheWrite: 0, output: 2.5 },
    });
    expect(UNKNOWN_MODEL_PRICE).toEqual({ input: 5, cacheRead: 0.5, cacheWrite: 6.25, output: 30 });
  });

  it('read the spend limit from the metadata, the default without one, and within its bounds', () => {
    expect(spendLimitOf({})).toBe(DEFAULT_SPEND_LIMIT);
    expect(spendLimitOf({ [AI_SPEND_LIMIT_METADATA]: '' })).toBe(DEFAULT_SPEND_LIMIT);
    expect(spendLimitOf({ [AI_SPEND_LIMIT_METADATA]: 'lots' })).toBe(DEFAULT_SPEND_LIMIT);
    expect(spendLimitOf({ [AI_SPEND_LIMIT_METADATA]: '7.5' })).toBe(7.5);
    expect(spendLimitOf({ [AI_SPEND_LIMIT_METADATA]: '0' })).toBe(MIN_SPEND_LIMIT);
    expect(spendLimitOf({ [AI_SPEND_LIMIT_METADATA]: '1e9' })).toBe(MAX_SPEND_LIMIT);
  });

  it("each have a name, a console on https, their keys' prefix and models with distinct ids, the default first", () => {
    for (const vendor of AI_VENDORS) {
      const { label, console, keyPrefix, api, models } = AI_PROVIDERS[vendor];
      expect(label, vendor).not.toBe('');
      expect(keyPrefix, vendor).not.toBe('');
      expect(new URL(console).protocol, vendor).toBe('https:');
      // an origin, which the CSP names as it is
      expect(new URL(api).origin, vendor).toBe(api);
      expect(new URL(api).protocol, vendor).toBe('https:');
      expect(models.length, vendor).toBeGreaterThan(0);
      expect(new Set(models.map(({ id }) => id)).size, vendor).toBe(models.length);
      expect(models.every(({ id, label }) => id !== '' && label !== ''), vendor).toBe(true);
      expect(DEFAULT_AI_MODELS[vendor], vendor).toBe(models[0]!.id);
      expect(AI_VENDOR_NAMES[vendor], vendor).toBe(label);
    }
  });

  it("name a model by its label, or by its id when it isn't in the list", () => {
    expect(aiModelLabel('anthropic', 'claude-sonnet-5-5')).toBe('Claude Sonnet 5.5');
    expect(aiModelLabel('anthropic', 'claude-opus-4-8')).toBe('claude-opus-4-8');
  });
});

describe("a Link Brick's brick_kind", () => {
  it('is added at the end of code without one, in Python or R, and code with one is kept', () => {
    expect(withLinkBrickKind('def handle() -> int:\n    return 1\n\n\n')).toBe("def handle() -> int:\n    return 1\n\nbrick_kind = 'link'\n");
    expect(withLinkBrickKind('handle <- function() 1\n', 'r')).toBe('handle <- function() 1\n\nbrick_kind <- "link"\n');
    for (const code of ["x = 1\nbrick_kind = 'link'\n", 'brick_kind <- "link"\nhandle <- function() 1\n', "brick_kind='link'"]) {
      expect(withLinkBrickKind(code)).toBe(code);
    }
  });
});

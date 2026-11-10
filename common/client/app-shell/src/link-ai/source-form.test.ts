import type { AssistantCredits, AssistantKeyStatus } from '@microquant/api-core';
import { AI_PROVIDERS } from '@microquant/contracts/assistant';
import { FAKE_RATE_CARD } from '@microquant/contracts/managed-ai-testing';
import { describe, expect, it } from 'vitest';
import { settingsToSave, shownForm, type FormPicks } from './source-form.ts';

const SET: AssistantKeyStatus = { set: true, vendor: 'anthropic', model: 'claude-sonnet-5-5', remember: true };
// A subscriber's credits on Pro, whose rate card starts with Claude Opus 5.5
const CREDITS: AssistantCredits = { plan: 'pro', unlimited: false, allowance: 1000, used: 900, balance: 100, available: true };
const NO_PICKS: FormPicks = { key: '' };

describe('shownForm', () => {
  it('shows the key alone, whatever source is saved, in a build without credits', () => {
    const shown = shownForm({ status: { ...SET, source: 'credits' }, linked: undefined, credits: undefined, offersCredits: false, picks: NO_PICKS });
    expect(shown).toMatchObject({ source: 'key', onCredits: false, vendor: 'anthropic', keyModel: 'claude-sonnet-5-5', remember: true, keySet: true, ready: true });
  });

  it('shows the saved source until the AI in use is read, then the one in use', () => {
    const status: AssistantKeyStatus = { ...SET, source: 'credits' };
    expect(shownForm({ status, linked: undefined, credits: CREDITS, offersCredits: true, picks: NO_PICKS }).source).toBe('credits');
    const linked = { linked: true, way: 'key', vendor: 'anthropic', model: 'claude-sonnet-5-5', label: '' } as const;
    expect(shownForm({ status, linked, credits: CREDITS, offersCredits: true, picks: NO_PICKS }).source).toBe('key');
    expect(shownForm({ status, linked, credits: CREDITS, offersCredits: true, picks: { ...NO_PICKS, source: 'credits' } }).source).toBe('credits');
  });

  it("shows another provider's first model, with no key set for it until one is typed", () => {
    const picks: FormPicks = { ...NO_PICKS, vendor: 'openai' };
    const shown = shownForm({ status: SET, linked: undefined, credits: undefined, offersCredits: false, picks });
    expect(shown).toMatchObject({ vendor: 'openai', keyModel: AI_PROVIDERS.openai.models[0]!.id, keySet: false, ready: false });
    expect(shownForm({ status: SET, linked: undefined, credits: undefined, offersCredits: false, picks: { ...picks, key: 'sk-typed' } }).ready).toBe(true);
  });

  it('lists a saved model the provider no longer offers, by its id', () => {
    const shown = shownForm({ status: { ...SET, model: 'retired-model' }, linked: undefined, credits: undefined, offersCredits: false, picks: NO_PICKS });
    expect(shown.keyModels.at(-1)).toEqual({ value: 'retired-model', label: 'retired-model' });
  });

  it("shows the plan's models, the one chosen or the plan's first, and is ready only with credits that can answer", () => {
    const status: AssistantKeyStatus = { ...SET, source: 'credits', creditsModel: 'claude-haiku-5-5' };
    const shown = shownForm({ status, linked: undefined, credits: CREDITS, offersCredits: true, picks: NO_PICKS, card: FAKE_RATE_CARD });
    expect(shown.creditsModel?.id).toBe('claude-haiku-5-5');
    expect(shown.plan[0]?.id).toBe('claude-opus-5-5');
    expect(shown.ready).toBe(true);
    const signedOut = shownForm({ status, linked: undefined, credits: null, offersCredits: true, picks: NO_PICKS, card: FAKE_RATE_CARD });
    expect(signedOut).toMatchObject({ onCredits: true, plan: [], creditsModel: undefined, ready: false });
  });

  it('shows no model for the credits without a rate card, and is ready only while credits are left', () => {
    const status: AssistantKeyStatus = { ...SET, source: 'credits' };
    expect(shownForm({ status, linked: undefined, credits: CREDITS, offersCredits: true, picks: NO_PICKS })).toMatchObject({ plan: [], creditsModel: undefined, ready: true });
    const spent = { ...CREDITS, balance: 0, available: false };
    expect(shownForm({ status, linked: undefined, credits: spent, offersCredits: true, picks: NO_PICKS }).ready).toBe(false);
  });
});

describe('settingsToSave', () => {
  const onCredits = shownForm({
    status: { ...SET, source: 'credits' }, linked: undefined, credits: CREDITS, offersCredits: true, picks: { ...NO_PICKS, vendor: 'openai' }, card: FAKE_RATE_CARD,
  });

  it("saves the credits and their model, and leaves the key's provider alone, with no key typed", () => {
    expect(settingsToSave(onCredits, '', true)).toEqual({ source: 'credits', creditsModel: 'claude-opus-5-5' });
  });

  it("saves the key's provider, model and Remember with a key typed", () => {
    expect(settingsToSave(onCredits, 'sk-typed', true)).toEqual({
      key: 'sk-typed', source: 'credits', vendor: 'openai', model: AI_PROVIDERS.openai.models[0]!.id, remember: true, creditsModel: 'claude-opus-5-5',
    });
  });

  it('saves no source in a build without credits', () => {
    const shown = shownForm({ status: SET, linked: undefined, credits: undefined, offersCredits: false, picks: NO_PICKS });
    expect(settingsToSave(shown, '', false)).toEqual({ vendor: 'anthropic', model: 'claude-sonnet-5-5', remember: true });
  });
});

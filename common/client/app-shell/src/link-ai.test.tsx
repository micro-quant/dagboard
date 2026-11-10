// @vitest-environment jsdom
// jsdom provides the browser globals that React reads.
import { act } from 'react';
import type { AssistantCredits, AssistantKeyStatus } from '@microquant/api-core';
import { FAKE_RATE_CARD } from '@microquant/contracts/managed-ai-testing';
import { BackendProvider } from '@microquant/ui-core/core/backend/BackendProvider.tsx';
import { fakeBackend, type FakePorts } from '@microquant/ui-core/core/backend/fake-backend.ts';
import { ShellSlotsProvider } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAiLinked, type AiLinked } from './link-ai.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;

beforeEach(() => {
  root = createRoot(document.createElement('div'));
});

afterEach(() => {
  act(() => root.unmount());
});

/** Renders useAiLinked under a backend with the ports given, with a rate card for tests, and returns its latest result. */
function renderAiLinked(ports: FakePorts) {
  const result = { current: undefined as AiLinked | undefined };
  function Probe() {
    result.current = useAiLinked();
    return null;
  }
  act(() =>
    root.render(
      <BackendProvider backend={fakeBackend(ports)}>
        <QueryClientProvider client={new QueryClient()}>
          <ShellSlotsProvider slots={{ rateCard: FAKE_RATE_CARD }}>
            <Probe />
          </ShellSlotsProvider>
        </QueryClientProvider>
      </BackendProvider>,
    ),
  );
  return result;
}

const UNSET: AssistantKeyStatus = { set: false, vendor: 'anthropic', model: 'claude-opus-5-5', remember: false };

describe('useAiLinked', () => {
  it("is linked by the edition when the backend keeps no key, as studio's, and asks for no status", () => {
    expect(renderAiLinked({}).current).toEqual({ linked: true, way: 'edition', label: 'The assistant’s own AI' });
  });

  it("follows the key's status when the backend keeps one", async () => {
    const status = vi.fn(async () => UNSET);
    const linked = renderAiLinked({ assistantKey: { status } });
    expect(linked.current).toBeUndefined();
    await vi.waitFor(async () => {
      await act(() => new Promise((resolve) => setTimeout(resolve)));
      expect(linked.current).toEqual({ linked: false });
    });
    expect(status).toHaveBeenCalledOnce();
  });

  // A subscriber's credits on Pro, whose rate card starts with Claude Opus 5.5
  const CREDITS: AssistantCredits = { plan: 'pro', unlimited: false, allowance: 1000, used: 900, balance: 100, available: true };
  const SET: AssistantKeyStatus = { ...UNSET, set: true, model: 'claude-sonnet-5-5' };

  /** useAiLinked's result once it's read, with the key's status and the credits charged given. */
  async function linkedWith(status: AssistantKeyStatus, credits: AssistantCredits | null): Promise<AiLinked | undefined> {
    const linked = renderAiLinked({ assistantKey: { status: async () => status }, assistant: { credits: async () => credits } });
    await vi.waitFor(async () => {
      await act(() => new Promise((resolve) => setTimeout(resolve)));
      expect(linked.current).toBeDefined();
    });
    return linked.current;
  }

  it.each<[string, AssistantKeyStatus, AssistantCredits | null, AiLinked]>([
    ['the key once set, with no source chosen', SET, null, { linked: true, way: 'key', vendor: 'anthropic', model: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 · Own key' }],
    [
      "the credits with no key, and the plan's first model",
      UNSET, CREDITS, { linked: true, way: 'credits', model: 'claude-opus-5-5', label: 'Claude Opus 5.5 · AI credits · 100 credits left' },
    ],
    [
      'the credits once chosen, with their model, while a key is set',
      { ...SET, source: 'credits', creditsModel: 'claude-haiku-5-5' }, CREDITS,
      { linked: true, way: 'credits', model: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 · AI credits · 100 credits left' },
    ],
    [
      "the plan's first model, for a chosen one the plan dropped",
      { ...UNSET, source: 'credits', creditsModel: 'retired-model' }, { ...CREDITS, unlimited: true },
      { linked: true, way: 'credits', model: 'claude-opus-5-5', label: 'Claude Opus 5.5 · AI credits · Unlimited' },
    ],
    [
      'the key, for chosen credits with no one signed in',
      { ...SET, source: 'credits' }, null, { linked: true, way: 'key', vendor: 'anthropic', model: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 · Own key' },
    ],
    ['none, with no key and credits on a plan with no model', UNSET, { ...CREDITS, plan: 'free', available: false }, { linked: false }],
  ])('is %s', async (_, status, credits, expected) => {
    expect(await linkedWith(status, credits)).toEqual(expected);
  });
});

import type { AssistantCredits } from '@microquant/api-core';
import type { CreditsCard } from '@microquant/contracts/credits';
import { describe, expect, it } from 'vitest';

import {
  creditsDetail,
  creditsNote,
  creditsText,
  formatCredits,
  planModels,
  TYPICAL_QUESTION,
} from './credits.ts';

const CARD: CreditsCard = {
  models: [
    {
      id: 'big',
      title: 'Big',
      credits_per_million: { input: 500, cache_read: 50, cache_write: 500, output: 2500 },
      plans: ['enterprise'],
    },
    {
      id: 'small',
      title: 'Small',
      credits_per_million: { input: 100, cache_read: 10, cache_write: 100, output: 400 },
      plans: ['pro', 'enterprise'],
    },
  ],
};

const CREDITS: AssistantCredits = {
  plan: 'pro',
  unlimited: false,
  allowance: 1000,
  used: 100,
  balance: 900,
  available: true,
};

describe('planModels', () => {
  it("lists the plan's models in the card's order, with their rates and what a typical question costs", () => {
    expect(planModels('pro', CARD)).toEqual([
      {
        id: 'small',
        title: 'Small',
        rates: { input: 100, cache_read: 10, cache_write: 100, output: 400 },
        perMessage:
          (TYPICAL_QUESTION.input * 100 + TYPICAL_QUESTION.output * 400) / 1e6,
      },
    ]);
    expect(planModels('enterprise', CARD).map(({ id }) => id)).toEqual([
      'big',
      'small',
    ]);
    expect(planModels('free', CARD)).toEqual([]);
  });

  it('offers no model without a rate card', () => {
    expect(planModels('pro')).toEqual([]);
  });
});

describe('formatCredits', () => {
  it.each([
    [1234.4, '1,234'],
    [10, '10'],
    [9.96, '10'],
    [2.54, '2.5'],
    [0.05, '0.1'],
    [0.01, 'under 0.1'],
    [0, '0'],
  ])('shows %d as %s', (credits, shown) => {
    expect(formatCredits(credits)).toBe(shown);
  });

  it('says credit for one, and credits otherwise', () => {
    expect(creditsText(1)).toBe('1 credit');
    expect(creditsText(2.5)).toBe('2.5 credits');
    expect(creditsText(0)).toBe('0 credits');
  });
});

describe('creditsNote', () => {
  it('says when less than a tenth of the allowance is left, or none', () => {
    expect(creditsNote(CREDITS)).toBeUndefined();
    expect(creditsNote({ ...CREDITS, used: 901, balance: 99 })).toBe(
      'Less than a tenth of this month’s AI credits is left.'
    );
    expect(
      creditsNote({ ...CREDITS, used: 1000, balance: 0, available: false })
    ).toBe('Your org’s AI credits have run out.');
  });

  it('says nothing of unlimited credits', () => {
    expect(
      creditsNote({ ...CREDITS, unlimited: true, allowance: 0, balance: 0 })
    ).toBeUndefined();
  });
});

describe('creditsDetail', () => {
  it("splits the balance into the period's credits and the banked ones", () => {
    expect(creditsDetail({ ...CREDITS, balance: 120, banked: 20 })).toBe(
      '100 monthly · 20 banked'
    );
    expect(creditsDetail({ ...CREDITS, balance: 5, banked: 5 })).toBe(
      '0 monthly · 5 banked'
    );
  });

  it('says nothing of a balance that isn’t split, or unlimited credits', () => {
    expect(creditsDetail(CREDITS)).toBeUndefined();
    expect(
      creditsDetail({ ...CREDITS, unlimited: true, banked: 0 })
    ).toBeUndefined();
  });
});

import { describe, expect, it } from 'vitest';
import { stepCosts } from './ConversionInPanel.tsx';

describe("a conversion's step costs", () => {
  it('are what was spent since the step before, and nothing where the calls are not priced', () => {
    expect(stepCosts([{ spent: { cost: 0.1 } }, { spent: { cost: 0.1 } }, { spent: { cost: 0.35 } }, {}, { spent: { cost: 0.5 } }]).map((cost) => cost?.toFixed(2)))
      .toEqual(['0.10', '0.00', '0.25', undefined, '0.15']);
  });
});

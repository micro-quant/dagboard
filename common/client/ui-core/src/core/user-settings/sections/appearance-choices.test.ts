// The choices Appearance offers: the themes, in order, and the search's results in plain words.
import { describe, expect, it } from 'vitest';

import { SPOTLIGHT_RESULTS } from '../../types/UserSettings.ts';
import {
  spotlightResultLabel,
  spotlightResultsLabel,
  THEMES,
} from './appearance-choices.ts';

describe('THEMES', () => {
  it('offers light, dark and the system, each with its label and icon', () => {
    expect(
      THEMES.map(({ value, label, icon }) => ({ value, label, icon }))
    ).toEqual([
      { value: 'light', label: 'Light', icon: 'tabler:sun' },
      { value: 'dark', label: 'Dark', icon: 'tabler:moon' },
      { value: 'system', label: 'System', icon: 'tabler:device-desktop' },
    ]);
  });
});

describe("the search's results", () => {
  it('are called Spotlight Results where the edition says nothing', () => {
    expect(spotlightResultsLabel()).toBe('Spotlight Results');
  });

  it('name each stored choice in plain words', () => {
    expect(SPOTLIGHT_RESULTS.map(spotlightResultLabel)).toEqual([
      'Everything',
      'What fits the page',
    ]);
  });
});

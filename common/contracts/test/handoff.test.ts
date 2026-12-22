import { describe, expect, it } from 'vitest';
import { handOffFragment, MAX_HANDOFF_PROMPT, readHandOff } from '../src/handoff.ts';

describe('the hand-off to the app', () => {
  it('reads back what its fragment gives, with or without the #', () => {
    const handOff = { prompt: 'A stock’s price & its 50-day average, no. 1?', provider: 'anthropic', file: '0b6c1d3e' };
    const fragment = handOffFragment(handOff);
    expect(fragment).not.toMatch(/[ #&?](?!file=|provider=|prompt=)/);
    expect(readHandOff(fragment)).toEqual(handOff);
    expect(readHandOff(`#${fragment}`)).toEqual(handOff);
  });

  it('gives only what it names, and nothing for an empty or unknown fragment', () => {
    expect(handOffFragment({})).toBe('');
    expect(readHandOff('')).toEqual({});
    expect(readHandOff('#')).toEqual({});
    expect(readHandOff('#other=1&prompt=%20%20')).toEqual({});
    expect(readHandOff(handOffFragment({ prompt: 'Weekly sales' }))).toEqual({ prompt: 'Weekly sales' });
  });

  it('cuts the prompt to MAX_HANDOFF_PROMPT characters, both ways', () => {
    const long = 'x'.repeat(MAX_HANDOFF_PROMPT + 10);
    expect(readHandOff(handOffFragment({ prompt: long })).prompt).toHaveLength(MAX_HANDOFF_PROMPT);
    expect(readHandOff(`prompt=${long}`).prompt).toHaveLength(MAX_HANDOFF_PROMPT);
  });

  it('says that a prompt is a draft only when it is', () => {
    expect(readHandOff(handOffFragment({ prompt: 'Weekly sales', draft: true }))).toEqual({ prompt: 'Weekly sales', draft: true });
    expect(handOffFragment({ prompt: 'Weekly sales', draft: false })).toBe('prompt=Weekly+sales');
    expect(readHandOff('prompt=x&draft=0')).toEqual({ prompt: 'x' });
  });

  it('trims the prompt it reads', () => {
    expect(readHandOff(handOffFragment({ prompt: '  Weekly sales\n' })).prompt).toBe('Weekly sales');
  });
});

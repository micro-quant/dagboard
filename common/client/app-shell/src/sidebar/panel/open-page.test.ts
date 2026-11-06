import { describe, expect, it } from 'vitest';
import { samePage } from './open-page.ts';

describe('samePage', () => {
  it('matches the same path', () => {
    expect(samePage('/dagboards/sales', '/dagboards/sales')).toBe(true);
  });

  it('matches a path encoded on one side only', () => {
    expect(samePage('/dagboards/my%20sales', '/dagboards/my sales')).toBe(true);
    expect(samePage('/dagboards/caf%C3%A9', '/dagboards/café')).toBe(true);
  });

  it('compares a path that is not a valid encoding as it is', () => {
    expect(samePage('/dagboards/100%', '/dagboards/100%')).toBe(true);
    expect(samePage('/dagboards/100%', '/dagboards/100')).toBe(false);
  });

  it('tells different pages apart', () => {
    expect(samePage('/dagboards/sales', '/dagboards/costs')).toBe(false);
    expect(samePage('/', '/dagboards')).toBe(false);
  });
});

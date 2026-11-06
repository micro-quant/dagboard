import { describe, expect, it } from 'vitest';
import { pickerUrl, pickOf } from '../../src/drive-sign-in/picker.ts';

describe("a drive's own picker", () => {
  it("opens at the picker's page with the redirect, the state and the item a link names", () => {
    const url = new URL(pickerUrl('https://sign-in.example/picker?old=1', 'https://app.example/back', 'the-state', 'folder-1'));
    expect(url.origin + url.pathname).toBe('https://sign-in.example/picker');
    expect(Object.fromEntries(url.searchParams)).toEqual({ redirect_uri: 'https://app.example/back', state: 'the-state', item: 'folder-1' });
    expect(new URL(pickerUrl('https://sign-in.example/picker', 'https://app.example/back', 's')).searchParams.has('item')).toBe(false);
  });

  it('gives the folder picked, named by its id where the answer has no name, and none without one', () => {
    expect(pickOf({ state: 's', picked: 'id-1', name: 'Reports' })).toEqual({ id: 'id-1', name: 'Reports' });
    expect(pickOf({ state: 's', picked: 'id-1', name: '' })).toEqual({ id: 'id-1', name: 'id-1' });
    expect(pickOf({ state: 's', error: 'closed' })).toBeUndefined();
    expect(pickOf({ state: 's', picked: '' })).toBeUndefined();
    expect(pickOf(undefined)).toBeUndefined();
  });
});

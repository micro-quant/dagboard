import { describe, expect, it } from 'vitest';
import { StoredSignIns } from '../../src/drive-sign-in/stored.ts';
import { Device } from '../storage.ts';

const KEY = 'test.sign-in.';
const SESSION = { access: 'a', expires: 5, refresh: 'r' };

describe('the sign-ins as the window stores them', () => {
  it("keeps a sign-in in this tab's session and on the device, and forgets it in both", () => {
    const tab = new Device().tab();
    const stored = new StoredSignIns<'one'>(KEY, tab, () => true);
    stored.write('one', SESSION);
    expect(JSON.parse(tab.session.getItem(`${KEY}one`)!)).toEqual(SESSION);
    expect(JSON.parse(tab.local.getItem(`${KEY}one`)!)).toEqual(SESSION);
    expect(stored.read('one')).toEqual(SESSION);
    stored.write('one', undefined);
    expect(tab.session.getItem(`${KEY}one`)).toBeNull();
    expect(tab.local.getItem(`${KEY}one`)).toBeNull();
    expect(stored.read('one')).toBeUndefined();
  });

  it("reads the device's copy in a new tab, which keeps it for its session", () => {
    const device = new Device();
    new StoredSignIns<'one'>(KEY, device.tab(), () => true).write('one', SESSION);
    const tab = device.tab();
    expect(new StoredSignIns<'one'>(KEY, tab, () => true).read('one')).toEqual(SESSION);
    expect(tab.session.getItem(`${KEY}one`)).not.toBeNull();
  });

  it("keeps no copy on the device with remember off, and takes away one it kept from before as it's read", () => {
    const device = new Device();
    const first = device.tab();
    new StoredSignIns<'one'>(KEY, first, () => false).write('one', SESSION);
    expect(first.local.getItem(`${KEY}one`)).toBeNull();
    new StoredSignIns<'one'>(KEY, first, () => true).write('one', SESSION);
    const other = new StoredSignIns<'one'>(KEY, device.tab(), () => false);
    expect(other.read('one')).toBeUndefined();
    expect(other.onDevice('one')).toBeUndefined();
    expect(first.local.getItem(`${KEY}one`)).toBeNull();
    expect(new StoredSignIns<'one'>(KEY, first, () => false).read('one')).toEqual(SESSION);
  });

  it("copies this tab's sign-in to the device, or takes the copy away, as remember changes", () => {
    const tab = new Device().tab();
    let remember = false;
    const stored = new StoredSignIns<'one'>(KEY, tab, () => remember);
    stored.write('one', SESSION);
    remember = true;
    stored.rememberChanged('one');
    expect(tab.local.getItem(`${KEY}one`)).toBe(tab.session.getItem(`${KEY}one`));
    remember = false;
    stored.rememberChanged('one');
    expect(tab.local.getItem(`${KEY}one`)).toBeNull();
    expect(stored.read('one')).toEqual(SESSION);
  });

  it("follows the other tabs' changes, but keeps a sign-in taken off the device as remember turned off", () => {
    const tab = new Device().tab();
    const stored = new StoredSignIns<'one'>(KEY, tab, () => false);
    expect(stored.isAbout(`${KEY}one`, 'one')).toBe(true);
    expect(stored.isAbout(`${KEY}two`, 'one')).toBe(false);
    expect(stored.isAbout(null, 'one')).toBe(true);
    expect(stored.follow('one', `${KEY}one`, JSON.stringify(SESSION))).toBe(true);
    expect(stored.read('one')).toEqual(SESSION);
    expect(stored.follow('one', `${KEY}one`, null)).toBe(false);
    expect(stored.read('one')).toEqual(SESSION);
    // The site's data cleared
    expect(stored.follow('one', null, null)).toBe(true);
    expect(stored.read('one')).toBeUndefined();
  });

  it("reads nothing that isn't a sign-in, and keeps for its session one another tab renewed", () => {
    const tab = new Device().tab();
    const stored = new StoredSignIns<'one'>(KEY, tab, () => true);
    tab.local.setItem(`${KEY}one`, 'not json');
    expect(stored.read('one')).toBeUndefined();
    expect(stored.onDevice('one')).toBeUndefined();
    stored.adopt('one', SESSION);
    expect(stored.read('one')).toEqual(SESSION);
  });
});

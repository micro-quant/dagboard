// @vitest-environment jsdom
// The app's flags, on the app's harness: Settings has no Widgets, and Settings → Widgets no
// Package registries, Publishers or Install from npm, unless this browser turns them on, and a
// browser that blocks the site's storage keeps them off.
import { describe, expect, it, vi } from 'vitest';
import { NPM_SOURCES_KEY, npmSourcesOn, WIDGETS_SETTINGS_KEY, widgetsSettingsOn } from '../src/flags.ts';
import { closeApp, eventually, find, openApp, openSettingsFromSidebar } from './app.tsx';

/** Opens Settings → Widgets once the installed packages are listed, with its flag on. */
async function openWidgets(): Promise<Element> {
  localStorage.setItem(WIDGETS_SETTINGS_KEY, 'on');
  await openApp('/~');
  await openSettingsFromSidebar('widgets');
  await find('[data-testid="no-widgets"]');
  return document.querySelector('[data-testid="settings-section"]')!;
}

describe('Settings → Widgets', () => {
  it('is hidden, and shown once this browser turns it on', async () => {
    expect(widgetsSettingsOn()).toBe(false);
    await openApp('/~');
    await openSettingsFromSidebar('appearance');
    const sections = () => [...document.querySelectorAll<HTMLElement>('[data-section]')].map((link) => link.dataset.section);
    await eventually(() => expect(sections()).toContain('environments'));
    expect(sections()).not.toContain('widgets');
    closeApp();

    localStorage.setItem(WIDGETS_SETTINGS_KEY, 'on');
    expect(widgetsSettingsOn()).toBe(true);
    await openApp('/~');
    await openSettingsFromSidebar('widgets');
    await find('[data-testid="no-widgets"]');
  });
});

describe("Settings → Widgets' Package registries, Publishers and Install from npm", () => {
  it('are hidden, and shown once this browser turns them on', async () => {
    expect(npmSourcesOn()).toBe(false);
    let section = await openWidgets();
    expect(section.textContent).toContain("from a package registry. This app doesn't offer a package registry yet.");
    expect(section.textContent).not.toContain('Package registries');
    expect(section.textContent).not.toContain('Publishers');
    expect(section.querySelector('[data-testid="npm-package"]')).toBeNull();
    expect(section.querySelector('[data-testid="add-npm-source"]')).toBeNull();

    localStorage.setItem(NPM_SOURCES_KEY, 'on');
    expect(npmSourcesOn()).toBe(true);
    closeApp();
    section = await openWidgets();
    await find('[data-testid="add-npm-source"]');
    await find('[data-testid="no-publishers"]');
    expect(section.textContent).toContain('Package registries');
    expect(section.textContent).toContain('Publishers');
    expect(section.textContent).toContain('from a package registry you add and a publisher you allow.');
    expect(section.querySelector('[data-testid="npm-package"]')).not.toBeNull();
  });

  it("stay hidden for any other value, and in a browser that blocks the site's storage", () => {
    localStorage.setItem(NPM_SOURCES_KEY, 'true');
    localStorage.setItem(WIDGETS_SETTINGS_KEY, 'true');
    expect(npmSourcesOn()).toBe(false);
    expect(widgetsSettingsOn()).toBe(false);
    localStorage.setItem(NPM_SOURCES_KEY, 'on');
    localStorage.setItem(WIDGETS_SETTINGS_KEY, 'on');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('The site may not use storage', 'SecurityError');
    });
    expect(npmSourcesOn()).toBe(false);
    expect(widgetsSettingsOn()).toBe(false);
  });
});

// @vitest-environment jsdom
// Settings → Privacy, on the app's harness: the switch for error reports, on by default, which
// turns them off in this browser at once, as the list's status and a new tab show, and on again;
// the privacy policy's page; and the user's data: Delete your data and Restore factory settings,
// each asking first and then reloading to clear what it clears (browser-data.test.ts tests the
// clearing), with the workspace's download in Storage, which says why when the export fails.
import { describe, expect, it } from 'vitest';
import { CLEAR_KEY, pageReload } from '../src/browser-data.ts';
import { ERROR_REPORTS_KEY } from '../src/error-reports.ts';
import { click, closeApp, eventually, find, openApp, openSettingsFromSidebar } from './app.tsx';

/** The Privacy section's switch. */
async function errorReportsSwitch(): Promise<HTMLInputElement> {
  await find('[data-testid="settings-section"] h4', 'Privacy');
  // Mantine's switch is a label around its input, its track and its text
  const label = await find('[data-testid="settings-section"] label');
  expect(label.textContent).toContain('Error reports');
  return label.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
}

const status = () => document.querySelector('[data-section="privacy"]')?.textContent;
const confirmTitles = () => [...document.querySelectorAll('.mantine-Modal-title')].map((it) => it.textContent);

/** The button labelled `label` in the dialog titled `title`, not in Settings' own. */
const dialogButton = (title: string, label: string) =>
  eventually(() => {
    const dialog = [...document.querySelectorAll('.mantine-Modal-content')].find((it) => it.querySelector('.mantine-Modal-title')?.textContent === title);
    const button = [...(dialog?.querySelectorAll('button') ?? [])].find((it) => it.textContent?.trim() === label);
    expect(button).toBeDefined();
    return button!;
  });

/** The z-index of the dialog that holds `inside`, as Mantine sets it on the dialog's root. */
const zIndexOf = (inside: Element) => Number((inside.closest('.mantine-Modal-root') as HTMLElement).style.getPropertyValue('--mb-z-index'));

describe('Settings → Privacy', () => {
  it('says in one line what error reports are for, with no intro, no Page views and no Your data, and links the privacy policy', async () => {
    await openApp('/~');
    await openSettingsFromSidebar('privacy');
    const section = await find('[data-testid="settings-section"]');
    await eventually(() => expect(section.textContent).toContain('Send errors to help improve the app. This build sends none.'));
    expect(section.textContent).not.toContain('The workspace is kept');
    expect(section.textContent).not.toContain('Page views');
    expect([...section.querySelectorAll('a')].map((it) => it.textContent)).toEqual(['Privacy Policy']);
    // The site's page of it, which the link loads
    expect(section.querySelector('a')?.getAttribute('href')).toBe('/legal/privacy/');
    for (const action of ['Delete your data', 'Restore factory settings']) {
      expect(section.textContent).toContain(action);
    }
    // The workspace's download is Storage's
    expect(section.textContent).not.toContain('Download');
  });

  it.each([
    ['delete-data', 'Delete your data?', 'Delete', 'everything'],
    ['restore-settings', 'Restore factory settings?', 'Restore', 'settings'],
  ])('%s asks first, does nothing when cancelled, and once confirmed asks the next load to clear', async (button, title, confirm, cleared) => {
    const reloads: number[] = [];
    const { reload } = pageReload;
    pageReload.reload = () => void reloads.push(1);
    try {
      await openApp('/~');
      await openSettingsFromSidebar('privacy');
      await click(await find(`[data-testid="${button}"]`));
      // Over Settings, which it opens from, so that the user sees it
      expect(zIndexOf(await dialogButton(title, 'Cancel'))).toBeGreaterThan(zIndexOf(await find('[data-testid="settings-section"]')));
      await click(await dialogButton(title, 'Cancel'));
      await eventually(() => expect(confirmTitles()).not.toContain(title));
      expect(localStorage.getItem(CLEAR_KEY)).toBeNull();
      expect(reloads).toEqual([]);

      await click(await find(`[data-testid="${button}"]`));
      await click(await dialogButton(title, confirm));
      await eventually(() => expect(reloads).toEqual([1]));
      expect(localStorage.getItem(CLEAR_KEY)).toBe(cleared);
    } finally {
      closeApp();
      pageReload.reload = reload;
      localStorage.removeItem(CLEAR_KEY);
    }
  });

  it.each([
    ['delete-data', 'Delete your data?'],
    ['restore-settings', 'Restore factory settings?'],
  ])('%s closes alone on Escape, keeping Settings open, and gives the focus back to its button', async (button, title) => {
    try {
      await openApp('/~');
      await openSettingsFromSidebar('privacy');
      const opener = await find(`[data-testid="${button}"]`);
      opener.focus();
      await click(opener);
      await dialogButton(title, 'Cancel');

      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

      await eventually(() => expect(confirmTitles()).not.toContain(title));
      // Past both dialogs' transitions
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(document.querySelector('[data-testid="settings-section"]')).not.toBeNull();
      await eventually(() => expect(document.activeElement).toBe(document.querySelector(`[data-testid="${button}"]`)));

      // With nothing over it, Escape closes Settings
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await eventually(() => expect(document.querySelector('[data-testid="settings-section"]')).toBeNull());
    } finally {
      closeApp();
    }
  });

  it.each([
    ['delete-data', 'Delete your data?'],
    ['restore-settings', 'Restore factory settings?'],
  ])('%s closes alone on an Escape pressed as it appears, before it takes the focus, and gives the focus back to its button', async (button, title) => {
    // As a quick Enter, then Escape, does on a busy page: the key comes before the dialog's focus
    // trap has moved the focus into it
    const focusedAtEscape: (string | null)[] = [];
    const observer = new MutationObserver(() => {
      if (confirmTitles().includes(title)) {
        observer.disconnect();
        focusedAtEscape.push(document.activeElement!.getAttribute('data-testid'));
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
    });
    try {
      await openApp('/~');
      await openSettingsFromSidebar('privacy');
      const opener = await find(`[data-testid="${button}"]`);
      opener.focus();
      observer.observe(document.body, { childList: true, subtree: true });
      await click(opener);

      await eventually(() => expect(focusedAtEscape).toEqual([button]));
      await eventually(() => expect(confirmTitles()).not.toContain(title));
      // Past both dialogs' transitions
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(document.querySelector('[data-testid="settings-section"]')).not.toBeNull();
      await eventually(() => expect(document.activeElement).toBe(document.querySelector(`[data-testid="${button}"]`)));
    } finally {
      observer.disconnect();
      closeApp();
    }
  });

  it('puts each button in a group named by its action, so a screen reader says what Delete deletes', async () => {
    await openApp('/~');
    await openSettingsFromSidebar('privacy');
    for (const [button, action, line] of [
      ['delete-data', 'Delete your data', undefined],
      ['restore-settings', 'Restore factory settings', undefined],
    ]) {
      const group = (await find(`[data-testid="${button}"]`)).closest('[role="group"]');
      expect(group).not.toBeNull();
      expect(document.getElementById(group!.getAttribute('aria-labelledby')!)?.textContent).toBe(action);
      const described = group!.getAttribute('aria-describedby');
      expect(described === null ? undefined : document.getElementById(described)?.textContent).toBe(line);
    }
  });

  it("says why under Storage's Download workspace when the workspace's export fails, as an alert", async () => {
    const { backend } = await openApp('/~');
    backend.bundles!.export = async () => {
      throw new Error('the store is closed');
    };
    await openSettingsFromSidebar('storage');
    await click(await find('[data-testid="download-workspace"]'));
    const failed = await find('[data-testid="export-failed"]');
    expect(failed.textContent).toMatch(/^Couldn't export the workspace: .*the store is closed/);
    expect(failed.getAttribute('role')).toBe('alert');
  });

  it('turns error reports off in this browser at once, as a new tab sees, and on again', async () => {
    await openApp('/~');
    await openSettingsFromSidebar('privacy');
    let toggle = await errorReportsSwitch();
    expect(toggle.checked).toBe(true);
    expect(status()).toContain('Error reports on');

    await click(toggle);
    await eventually(() => expect(status()).toContain('Error reports off'));
    expect(toggle.checked).toBe(false);
    expect(localStorage.getItem(ERROR_REPORTS_KEY)).toBe('off');

    closeApp();
    await openApp('/~');
    await openSettingsFromSidebar('privacy');
    toggle = await errorReportsSwitch();
    expect(toggle.checked).toBe(false);
    await click(toggle);
    await eventually(() => expect(status()).toContain('Error reports on'));
    expect(localStorage.getItem(ERROR_REPORTS_KEY)).toBeNull();
  });
});

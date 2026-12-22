// @vitest-environment jsdom
// Settings → Environments → Variables, on the app's harness, and the store it keeps them in:
// the variables stay in a database of their own in this browser, apart from the workspace's, and
// the tab adds, edits and deletes them as the multi-user edition's Environments page does.
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { variableNameError } from '../src/environment/VariablesTab.tsx';
import { ENVIRONMENT_DB, onVariablesChange, VariableStore } from '../src/environment/variables.ts';
import { click, closeApp, eventually, find, openApp, openSettingsFromSidebar, typeInto } from './app.tsx';

/** The dialog's input at `index`: its form's Name, then its Value. */
const field = (index: number) =>
  eventually(() => {
    const input = document.querySelectorAll<HTMLInputElement>('.mantine-Modal-body input:not([type="file"])')[index];
    expect(input, `the dialog's input ${index}`).toBeDefined();
    return input!;
  });

const deleteDb = () =>
  new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase(ENVIRONMENT_DB);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });

afterEach(async () => {
  closeApp();
  await deleteDb();
});

describe('the variables in this browser', () => {
  it('keeps each by name, sorted, saves over one of the same name, and deletes one', async () => {
    const store = new VariableStore(() => new IDBFactory());
    expect(await store.list()).toEqual([]);
    const shared = new IDBFactory();
    const kept = new VariableStore(() => shared);
    await kept.put({ name: 'REGION', value: 'eu' });
    await kept.put({ name: 'API_ROOT', value: 'https://example.com' });
    await kept.put({ name: 'REGION', value: 'us' });
    expect(await kept.list()).toEqual([{ name: 'API_ROOT', value: 'https://example.com' }, { name: 'REGION', value: 'us' }]);
    await kept.delete('API_ROOT');
    await kept.delete('NOT_THERE');
    expect(await new VariableStore(() => shared).list()).toEqual([{ name: 'REGION', value: 'us' }]);
  });

  it('says each change on the channel', async () => {
    let heard = 0;
    const stop = onVariablesChange(() => (heard += 1));
    const store = new VariableStore(() => new IDBFactory());
    await store.put({ name: 'REGION', value: 'eu' });
    await store.delete('REGION');
    await eventually(() => expect(heard).toBe(2));
    stop();
  });

  it("refuses the names a brick's environment can't hold, as the multi-user edition does", () => {
    expect(variableNameError('')).toBe('Name is required');
    expect(variableNameError(' REGION')).toBe('The name starts or ends with a space');
    expect(variableNameError('REGION=eu')).toBe('Enter the name alone, without "=": the value goes in its own field');
    expect(variableNameError('RE\nGION')).toBe('The name holds a control character');
    expect(variableNameError('REGION')).toBeUndefined();
  });
});

describe('Settings → Environments → Variables', () => {
  const rows = () => [...document.querySelectorAll('[data-testid="variables-table"] tbody tr')].map((row) => [...row.querySelectorAll('td')].slice(0, 2).map((cell) => cell.textContent));

  it('adds a variable, edits its value and deletes it, keeping it in this browser', async () => {
    await openApp('/~');
    await openSettingsFromSidebar('environments');
    await click(await find('[data-testid="environment-tab-variables"]'));
    await find('[data-testid="variables-empty"]', 'There are no variables yet. Add one with New Variable.');

    await click(await find('[data-testid="new-variable"]'));
    await find('.mantine-Modal-title', 'Create new variable');
    await typeInto(await field(0), 'REGION');
    await typeInto(await field(1), 'eu');
    await click(await find('.mantine-Modal-body button[type="submit"]'));
    await eventually(() => expect(rows()).toEqual([['REGION', 'eu']]));
    expect(await new VariableStore().list()).toEqual([{ name: 'REGION', value: 'eu' }]);

    await click(await find('[aria-label="Edit variable REGION"]'));
    await find('.mantine-Modal-title', 'Edit variable REGION');
    expect((await field(0)).disabled).toBe(true);
    await typeInto(await field(1), 'us');
    await click(await find('.mantine-Modal-body button[type="submit"]'));
    await eventually(() => expect(rows()).toEqual([['REGION', 'us']]));

    await click(await find('[aria-label="Delete variable REGION"]'));
    await find('.mantine-Modal-title', 'Delete variable');
    await typeInto(await find<HTMLInputElement>('.mantine-Modal-body input:not([type="file"])'), 'Delete');
    await click(await find('.mantine-Modal-body button[type="submit"]'));
    await find('[data-testid="variables-empty"]', 'There are no variables yet. Add one with New Variable.');
    expect(await new VariableStore().list()).toEqual([]);
  });

  it('refuses a second variable of a name it has', async () => {
    await new VariableStore().put({ name: 'REGION', value: 'eu' });
    await openApp('/~');
    await openSettingsFromSidebar('environments');
    await click(await find('[data-testid="environment-tab-variables"]'));
    await eventually(() => expect(rows()).toEqual([['REGION', 'eu']]));
    await click(await find('[data-testid="new-variable"]'));
    await typeInto(await field(0), 'REGION');
    await typeInto(await field(1), 'us');
    await click(await find('.mantine-Modal-body button[type="submit"]'));
    await eventually(() =>
      expect(document.querySelector('.mantine-Modal-body')?.textContent).toContain('There is a variable of this name already: edit that one to change its value'),
    );
    expect(await new VariableStore().list()).toEqual([{ name: 'REGION', value: 'eu' }]);
  });
});

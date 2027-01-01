// @vitest-environment jsdom
// Export and Import of Settings → Environments: one file with the variables as they are and the
// secrets encrypted, so only the passphrase opens them, and its import, which shows each item as
// New, Same or Different and replaces this browser's only where the user ticks Replace.
import { afterEach, describe, expect, it } from 'vitest';
import { ENVIRONMENT_DB } from '../src/environment/db.ts';
import { exportEnvironment, openImport } from '../src/environment/EnvironmentTransfer.tsx';
import { SecretStore } from '../src/environment/secrets.ts';
import { itemsToSave, NotAnExport, planImport, readEnvironmentFile, writeEnvironmentFile } from '../src/environment/transfer.ts';
import { VariableStore } from '../src/environment/variables.ts';
import { secretVault } from '../src/environment/vault.ts';
import { click, closeApp, eventually, find, openApp, openSettingsFromSidebar, typeInto } from './app.tsx';

const PASSPHRASE = 'correct horse battery';

const deleteDb = () =>
  new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase(ENVIRONMENT_DB);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });

afterEach(async () => {
  secretVault().lock();
  closeApp();
  await deleteDb();
});

describe('the export file', () => {
  it('reads what it wrote, and a file of secrets alone, and refuses anything else', () => {
    const secrets = { passphrase: { salt: 'cw==', iterations: 1000, iv: 'aQ==', key: 'aw==' }, secrets: [{ name: 'KEY', hosts: ['api.example.com'], placeholder: 'mqsec_x', iv: 'aQ==', value: 'dg==' }] };
    expect(readEnvironmentFile(writeEnvironmentFile({ variables: [{ name: 'REGION', value: 'eu' }], secrets }))).toEqual({ variables: [{ name: 'REGION', value: 'eu' }], secrets });
    expect(readEnvironmentFile(writeEnvironmentFile({ variables: [] }))).toEqual({ variables: [] });
    expect(readEnvironmentFile(JSON.stringify({ format: 'dagboard-secrets', version: 1, ...secrets }))).toEqual({ variables: [], secrets: expect.objectContaining(secrets) });
    for (const text of ['nope', '{}', JSON.stringify({ format: 'dagboard-environment', variables: [{ name: 1 }] })]) {
      expect(() => readEnvironmentFile(text)).toThrow(NotAnExport);
    }
  });

  it('says what each item would change, and saves the new ones and the different ones to replace', () => {
    const items = planImport(
      {
        variables: [{ name: 'REGION', value: 'us' }, { name: 'API_ROOT', value: 'https://x' }, { name: 'SAME', value: '1' }],
        secrets: [{ name: 'KEY', value: 'k', hosts: ['a.example.com'] }, { name: 'HOSTS', value: 'h', hosts: ['b.example.com'] }],
      },
      {
        variables: [{ name: 'REGION', value: 'eu' }, { name: 'SAME', value: '1' }],
        secrets: [{ name: 'HOSTS', value: 'h', hosts: ['c.example.com'] }],
      },
    );
    expect(items.map(({ kind, name, status }) => `${kind} ${name} ${status}`)).toEqual([
      'variable API_ROOT new', 'variable REGION different', 'variable SAME same', 'secret HOSTS different', 'secret KEY new',
    ]);
    expect(items[1]).toMatchObject({ current: 'eu', value: 'us' });
    expect(itemsToSave(items, new Set()).map(({ name }) => name)).toEqual(['API_ROOT', 'KEY']);
    expect(itemsToSave(items, new Set(['variable:REGION'])).map(({ name }) => name)).toEqual(['API_ROOT', 'REGION', 'KEY']);
  });
});

describe('Export and Import', () => {
  it("exports the variables as they are and the secrets encrypted, once they're unlocked", async () => {
    await new VariableStore().put({ name: 'REGION', value: 'eu' });
    expect(JSON.parse((await exportEnvironment())!)).toEqual({ format: 'dagboard-environment', version: 1, variables: [{ name: 'REGION', value: 'eu' }] });

    await secretVault().create(PASSPHRASE);
    await secretVault().save('API_KEY', 's3cr3t', ['api.example.com']);
    const text = (await exportEnvironment())!;
    expect(text).not.toContain('s3cr3t');
    expect(JSON.parse(text)).toMatchObject({ variables: [{ name: 'REGION', value: 'eu' }], secrets: { secrets: [{ name: 'API_KEY', hosts: ['api.example.com'] }] } });
    await expect(secretVault().open(readEnvironmentFile(text).secrets!, PASSPHRASE)).resolves.toEqual([{ name: 'API_KEY', value: 's3cr3t', hosts: ['api.example.com'] }]);
  }, 30_000);

  it('imports into a browser with none, taking the passphrase of the file as its own', async () => {
    await secretVault().create(PASSPHRASE);
    await secretVault().save('API_KEY', 's3cr3t', ['api.example.com']);
    await new VariableStore().put({ name: 'REGION', value: 'eu' });
    const text = (await exportEnvironment())!;
    secretVault().lock();
    await deleteDb();

    await openApp('/~');
    await openSettingsFromSidebar('environments');
    await click(await find('[data-testid="environment-tab-variables"]'));
    await openImport(text);
    await typeInto(await find<HTMLInputElement>('[data-testid="import-passphrase"]'), 'wrong passphrase');
    await click(await find('[data-testid="import-open"]'));
    await find('[role="alert"]', "That passphrase doesn't unlock this file.");
    await typeInto(await find<HTMLInputElement>('[data-testid="import-passphrase"]'), PASSPHRASE);
    await click(await find('[data-testid="import-open"]'));
    await find('[data-testid="import-items"]');
    await click(await find('[data-testid="import-save"]', 'Import 2'));
    await eventually(async () => expect(await new VariableStore().list()).toEqual([{ name: 'REGION', value: 'eu' }]));
    await eventually(async () => expect((await new SecretStore().list()).map(({ name }) => name)).toEqual(['API_KEY']));
    expect(await secretVault().values(['API_KEY'])).toEqual(new Map([['API_KEY', 's3cr3t']]));
    secretVault().lock();
    await secretVault().unlockWithPassphrase(PASSPHRASE);
  }, 30_000);

  it("keeps this browser's value of a different item unless Replace is ticked, and its secret's placeholder", async () => {
    await secretVault().create(PASSPHRASE);
    await secretVault().save('API_KEY', 'old', ['api.example.com']);
    const { placeholder } = (await new SecretStore().list())[0]!;
    await new VariableStore().put({ name: 'REGION', value: 'eu' });
    await new VariableStore().put({ name: 'MODE', value: 'fast' });
    // The file's: REGION us, MODE slow, API_KEY new, from another browser with the same passphrase
    await secretVault().save('API_KEY', 'new', ['api.example.com']);
    const file = JSON.parse((await exportEnvironment())!) as { secrets: unknown };
    await secretVault().save('API_KEY', 'old', ['api.example.com']);
    const text = JSON.stringify({ format: 'dagboard-environment', version: 1, variables: [{ name: 'REGION', value: 'us' }, { name: 'MODE', value: 'slow' }], secrets: file.secrets });

    await openApp('/~');
    await openSettingsFromSidebar('environments');
    await click(await find('[data-testid="environment-tab-variables"]'));
    await openImport(text);
    await typeInto(await find<HTMLInputElement>('[data-testid="import-passphrase"]'), PASSPHRASE);
    await click(await find('[data-testid="import-open"]'));
    await find('[data-testid="import-items"]');
    expect(document.querySelector('[data-testid="import-items"]')?.textContent).toContain('Here: eu. In the file: us.');
    await find('[data-testid="import-save"]', 'Import 0');
    await click(await find('[aria-label="Replace REGION"]'));
    await click(await find('[aria-label="Replace API_KEY"]'));
    await click(await find('[data-testid="import-save"]', 'Import 2'));
    await eventually(async () => expect(await new VariableStore().list()).toEqual([{ name: 'MODE', value: 'fast' }, { name: 'REGION', value: 'us' }]));
    await eventually(async () => expect(await secretVault().values(['API_KEY'])).toEqual(new Map([['API_KEY', 'new']])));
    expect((await new SecretStore().list())[0]!.placeholder).toBe(placeholder);
  }, 30_000);
});

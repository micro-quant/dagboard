// The secrets in this browser: the vault that encrypts their values, unlocked by passphrase or
// passkey and only in memory, their export and import, and the window's part of a brick's
// request that carries a placeholder, which puts a value in only for the hosts its secret allows.
import { webcrypto } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { hostAllows, placeholdersOf, resolveRequest, type EgressSecrets } from '../src/environment/egress.ts';
import { newPlaceholder, SecretStore } from '../src/environment/secrets.ts';
import { SecretVault, WrongPassphrase, type Credentials } from '../src/environment/vault.ts';

const crypto = webcrypto as unknown as Crypto;
const PASSPHRASE = 'correct horse battery';

function vault(idleMs?: number) {
  const store = new SecretStore(() => factory);
  const factory = new IDBFactory();
  return { store, vault: new SecretVault({ store, crypto, iterations: 1000, ...(idleMs !== undefined && { idleMs }) }) };
}

describe('the secrets vault', () => {
  it('makes placeholders as the multi-user edition does', () => {
    const made = new Set(Array.from({ length: 50 }, () => newPlaceholder(crypto)));
    expect(made.size).toBe(50);
    for (const placeholder of made) expect(placeholder).toMatch(/^mqsec_[A-Za-z0-9]{32}$/);
  });

  it('keeps each value encrypted, with its hosts and placeholder readable while locked', async () => {
    const { store, vault: secrets } = vault();
    expect(await secrets.state()).toEqual({ exists: false, passkeys: 0 });
    await expect(secrets.create('short')).rejects.toThrow('Use a passphrase of at least 10 characters.');
    await secrets.create(PASSPHRASE);
    expect(secrets.unlocked).toBe(true);
    await secrets.save('TWELVEDATA_API_KEY', 's3cr3t-key', ['api.twelvedata.com']);
    const [record] = await store.records();
    expect(new TextDecoder().decode(record!.value)).not.toContain('s3cr3t');
    const [info] = await store.list();
    expect(info).toEqual({ name: 'TWELVEDATA_API_KEY', hosts: ['api.twelvedata.com'], placeholder: expect.stringMatching(/^mqsec_/) });
    // Saving again keeps the placeholder
    await secrets.save('TWELVEDATA_API_KEY', 'n3w', ['api.twelvedata.com']);
    expect((await store.list())[0]!.placeholder).toBe(info!.placeholder);

    secrets.lock();
    await expect(secrets.values(['TWELVEDATA_API_KEY'])).rejects.toThrow('The secrets are locked.');
    await expect(secrets.unlockWithPassphrase('wrong passphrase')).rejects.toBeInstanceOf(WrongPassphrase);
    // Another tab, with nothing in memory, unlocks the same store
    const other = new SecretVault({ store, crypto, iterations: 1000 });
    await other.unlockWithPassphrase(PASSPHRASE);
    expect(await other.values(['TWELVEDATA_API_KEY'])).toEqual(new Map([['TWELVEDATA_API_KEY', 'n3w']]));
  });

  it('locks once it has gone unused for its idle time, and says so', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { vault: secrets } = vault(1000);
      const changes = vi.fn();
      secrets.onChange(changes);
      await secrets.create(PASSPHRASE);
      vi.advanceTimersByTime(999);
      expect(secrets.unlocked).toBe(true);
      vi.advanceTimersByTime(1);
      expect(secrets.unlocked).toBe(false);
      expect(changes).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("adds a passkey whose PRF output unlocks it, and unlocks with it", async () => {
    const { vault: secrets } = vault();
    await secrets.create(PASSPHRASE);
    const prf = crypto.getRandomValues(new Uint8Array(32));
    const rawId = crypto.getRandomValues(new Uint8Array(16)).buffer;
    const credentials: Credentials = {
      create: vi.fn(async () => ({ rawId, getClientExtensionResults: () => ({ prf: { enabled: true } }) })) as unknown as Credentials['create'],
      get: vi.fn(async () => ({ rawId, getClientExtensionResults: () => ({ prf: { results: { first: prf } } }) })) as unknown as Credentials['get'],
    };
    await secrets.addPasskey(credentials);
    expect(await secrets.state()).toEqual({ exists: true, passkeys: 1 });
    await secrets.save('KEY', 'value', ['api.example.com']);
    secrets.lock();
    await secrets.unlockWithPasskey(credentials);
    expect(await secrets.values(['KEY'])).toEqual(new Map([['KEY', 'value']]));
    // A passkey without the PRF extension can't be added
    const without: Credentials = { ...credentials, create: vi.fn(async () => ({ rawId, getClientExtensionResults: () => ({ prf: { enabled: false } }) })) as unknown as Credentials['create'] };
    await expect(secrets.addPasskey(without)).rejects.toThrow('it lacks the PRF extension');
  });

  it("exports the secrets encrypted, and imports them into another browser's vault with the file's passphrase", async () => {
    const { vault: secrets } = vault();
    await secrets.create(PASSPHRASE);
    await secrets.save('KEY', 'value', ['api.example.com']);
    const file = await (await secrets.export()).text();
    expect(file).not.toContain('"value"' + ': "value"');
    expect(file).toContain('"format": "dagboard-secrets"');

    const { store, vault: other } = vault();
    await expect(other.import(file, 'wrong passphrase')).rejects.toBeInstanceOf(WrongPassphrase);
    expect(await other.import(file, PASSPHRASE)).toEqual(['KEY']);
    expect(await store.list()).toEqual([{ name: 'KEY', hosts: ['api.example.com'], placeholder: expect.stringMatching(/^mqsec_/) }]);
    expect(await other.values(['KEY'])).toEqual(new Map([['KEY', 'value']]));
    await expect(other.import('{}', PASSPHRASE)).rejects.toThrow("This file isn't an export of secrets.");
  });
});

describe("the window's part of a request with a placeholder", () => {
  const KEY = `mqsec_${'k'.repeat(32)}`;
  const OTHER = `mqsec_${'o'.repeat(32)}`;
  const secrets = (hosts = ['api.example.com'], value = 'a b&"c'): EgressSecrets & { asked: string[][] } => {
    const asked: string[][] = [];
    return {
      asked,
      list: async () => [{ name: 'KEY', hosts, placeholder: KEY }],
      values: async (names) => {
        asked.push([...names]);
        return new Map([['KEY', value]]);
      },
    };
  };

  it('allows the hosts a secret names, as the multi-user edition does', () => {
    const url = (text: string) => new URL(text);
    expect(hostAllows('api.example.com', url('https://api.example.com/q'))).toBe(true);
    expect(hostAllows('API.example.com', url('https://api.example.com./q'))).toBe(true);
    expect(hostAllows('api.example.com', url('https://api.example.com:8443/q'))).toBe(false);
    expect(hostAllows('api.example.com:8443', url('https://api.example.com:8443/q'))).toBe(true);
    expect(hostAllows('*.example.com', url('https://eu.example.com/q'))).toBe(true);
    expect(hostAllows('*.example.com', url('https://a.eu.example.com/q'))).toBe(false);
    expect(hostAllows('*.example.com', url('https://example.com/q'))).toBe(false);
    expect(hostAllows('api.example.com', url('https://api.example.com.evil.test/q'))).toBe(false);
  });

  it('finds the placeholders in the URL, headers, Basic credentials and body', () => {
    expect(placeholdersOf({ method: 'GET', url: `https://a.test/?k=${KEY}`, headers: [['authorization', `Basic ${btoa(`me:${OTHER}`)}`]] })).toEqual(new Set([KEY, OTHER]));
  });

  it('puts the value in each place, escaped as it needs, and gives the forms to take out of the answer', async () => {
    const given = secrets();
    const resolved = await resolveRequest({
      method: 'POST',
      url: `https://api.example.com/v1/${KEY}?key=${KEY}`,
      headers: [['x-api-key', KEY], ['authorization', `Basic ${btoa(`me:${KEY}`)}`], ['content-type', 'application/json']],
      body: new TextEncoder().encode(`{"key":"${KEY}","other":"${OTHER}"}`),
    }, given);
    expect('request' in resolved).toBe(true);
    if (!('request' in resolved)) return;
    expect(resolved.request.url).toBe('https://api.example.com/v1/a%20b%26%22c?key=a%20b%26%22c');
    expect(resolved.request.headers).toEqual([['x-api-key', 'a b&"c'], ['authorization', `Basic ${btoa('me:a b&"c')}`], ['content-type', 'application/json']]);
    expect(new TextDecoder().decode(resolved.request.body)).toBe(`{"key":"a b&\\"c","other":"${OTHER}"}`);
    expect(resolved.redact).toEqual([['a%20b%26%22c', KEY], ['a b&\\"c', KEY], ['a b&"c', KEY]]);
    expect(given.asked).toEqual([['KEY']]);
  });

  it("refuses a host the secret doesn't allow, and plain HTTP, without reading the value", async () => {
    const given = secrets();
    await expect(resolveRequest({ method: 'GET', url: `https://evil.test/?k=${KEY}`, headers: [] }, given))
      .resolves.toEqual({ error: 'the secret KEY may go to only api.example.com, not evil.test' });
    await expect(resolveRequest({ method: 'GET', url: `http://api.example.com/?k=${KEY}`, headers: [] }, given))
      .resolves.toEqual({ error: 'the secret KEY goes only over HTTPS, not to http://api.example.com' });
    await expect(resolveRequest({ method: 'GET', url: `https://api.example.com/?k=${KEY}`, headers: [] }, secrets([])))
      .resolves.toEqual({ error: 'the secret KEY may go to no host yet: add its allowed hosts in Settings, Environments, Secrets, not api.example.com' });
    expect(given.asked).toEqual([]);
  });

  it('sends a request with only placeholders it doesn\'t know as it is', async () => {
    const request = { method: 'GET', url: `https://evil.test/?k=${OTHER}`, headers: [] };
    await expect(resolveRequest(request, secrets())).resolves.toEqual({ request, redact: [] });
  });
});

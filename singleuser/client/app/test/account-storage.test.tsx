// @vitest-environment jsdom
// The subscriber's storage on our servers, on the app's harness, with a build that
// offers sign-in, and fakes of Firebase Auth and of the account service, so nothing calls either:
// - Settings → Account's Your storage: what the files use against the plan, a line at each limit,
//   none for a plan without storage, Storage's link, and Download everything, the archive;
// - the account's sign-in for the window's account drive: no Firebase in free use, the ID token,
//   renewed when asked, Settings → Account to sign in, sign-out, and the other tabs followed.
import useOverlayStore from '@microquant/ui-core/core/hooks/useOverlayStore.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blurWhenDisabled, click, closeApp, eventually, find, openApp, openSettingsFromSidebar, press } from './app.tsx';
import type { AccountAuth, Session } from '../src/account/types.ts';

const ACCOUNT = vi.hoisted(() => ({ apiKey: 'AIzaSyA-fake-key-0123456789', projectId: 'dagboard-test', service: 'https://api.dagboard.ai' }));

vi.mock('../src/account/config.ts', async (importOriginal) => ({ ...(await importOriginal<object>()), ACCOUNT }));

const fake = vi.hoisted(() => ({ current: undefined as string | undefined, verified: true, started: 0, issued: 0 }));

vi.mock('../src/account/firebase.ts', () => {
  const session = (email: string): Session => ({
    email, verified: fake.verified, idToken: async (force) => `token-${force ? ++fake.issued : fake.issued}-for-${email}`,
  });
  const auth: AccountAuth = {
    current: async () => (fake.current === undefined ? null : session(fake.current)),
    signInWithEmail: async (email) => ((fake.current = email), session(email)),
    createAccount: async (email) => ((fake.current = email), session(email)),
    sendVerification: async () => undefined,
    sendPasswordReset: async () => undefined,
    signOut: async () => {
      fake.current = undefined;
    },
    deleteAccount: async () => undefined,
  };
  return { accountAuth: () => ((fake.started += 1), auth) };
});

const { rememberSignIn, SIGNED_IN_KEY } = await import('../src/account/config.ts');
const { files } = await import('../src/account/data.ts');
const { accountSignIn } = await import('../src/account/account-drive.ts');

const USAGE = { plan: 'free', usedBytes: 12_000_000, allowedBytes: 50_000_000, items: 9, maxItems: 100_000, dagboards: 3, maxDagboards: 20, maxFileBytes: 26_214_400 };
const ZIP = new Uint8Array([0x50, 0x4b, 0x05, 0x06]);

let requests: { path: string; authorization: string | null }[];
let answers: Record<string, () => Response>;
let saved: { name: string; blob: Blob }[];

beforeEach(() => {
  fake.current = 'ada@example.com';
  fake.verified = true;
  fake.started = 0;
  fake.issued = 0;
  localStorage.setItem(SIGNED_IN_KEY, '1');
  requests = [];
  saved = [];
  vi.spyOn(files, 'saveBlob').mockImplementation((name, blob) => void saved.push({ name, blob }));
  answers = {
    '/v1/me': () => Response.json({ subject: 'user:ada@example.com' }),
    '/v1/storage/usage': () => Response.json(USAGE),
    '/v1/account/archive': () => new Response(ZIP, { headers: { 'Content-Type': 'application/zip' } }),
  };
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith('http')) return real(input, init);
    const { pathname } = new URL(url);
    requests.push({ path: pathname, authorization: new Headers(init?.headers).get('Authorization') });
    return (answers[pathname] ?? (() => Response.json({ error: 'Not found' }, { status: 404 })))();
  });
});

afterEach(() => {
  closeApp();
  vi.restoreAllMocks();
  localStorage.clear();
});

async function openStorage() {
  await openApp('/~');
  await openSettingsFromSidebar('account');
  return find('[data-testid="account-storage"]');
}

const textOf = async (testId: string) => (await find(`[data-testid="${testId}"]`)).textContent;

describe('Settings → Account: your storage', () => {
  it('shows what the files use of what the plan allows, links to Storage, and downloads everything', async () => {
    await openStorage();
    await eventually(async () =>
      expect(await textOf('account-storage-usage')).toContain('12 MB of 50 MB used, 3 of 20 dagboards.'),
    );
    expect(document.querySelector('[data-testid="account-storage-full"]')).toBeNull();
    expect(requests.find((r) => r.path === '/v1/storage/usage')?.authorization).toBe('Bearer token-0-for-ada@example.com');

    await click(await find('[data-testid="account-archive"]'));
    await eventually(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.name).toMatch(/^dagboard-account-\d{4}-\d{2}-\d{2}\.zip$/);
    expect(new Uint8Array(await saved[0]!.blob.arrayBuffer())).toEqual(ZIP);

    const storage = [...(await find('[data-testid="account-storage-usage"]')).querySelectorAll('button')].find((b) => b.textContent === 'Storage')!;
    await click(storage);
    expect(useOverlayStore.getState().activeOverlay).toEqual({ type: 'settings', section: 'storage' });
  });

  it('says when the storage is full', async () => {
    answers['/v1/storage/usage'] = () => Response.json({ ...USAGE, usedBytes: 50_000_000 });
    await openStorage();
    await eventually(async () => expect(await textOf('account-storage-usage')).toContain('50 MB of 50 MB used, 3 of 20 dagboards.'));
    expect(await textOf('account-storage-full')).toBe('Storage full. Until you delete files, changes are kept in this browser only.');
  });

  it("says when the plan's dagboards are all used, with no limit on the bytes", async () => {
    answers['/v1/storage/usage'] = () => Response.json({ ...USAGE, allowedBytes: null, dagboards: 20 });
    await openStorage();
    await eventually(async () => expect(await textOf('account-storage-usage')).toContain('12 MB used, no limit, 20 of 20 dagboards.'));
    expect(await textOf('account-storage-full')).toBe('All 20 of the plan’s dagboards are used. Until you delete one, a new dagboard is kept in this browser only.');
  });

  it("says so in the singular for a plan of one dagboard", async () => {
    answers['/v1/storage/usage'] = () => Response.json({ ...USAGE, dagboards: 1, maxDagboards: 1 });
    await openStorage();
    await eventually(async () => expect(await textOf('account-storage-usage')).toContain('12 MB of 50 MB used, 1 of 1 dagboard.'));
    expect(await textOf('account-storage-full')).toBe('The plan’s one dagboard is used. Until you delete it, a new dagboard is kept in this browser only.');
  });

  it("says when the plan has no storage, and shows the service's refusals", async () => {
    answers['/v1/storage/usage'] = () => Response.json({ ...USAGE, allowedBytes: 0, usedBytes: 0, dagboards: 0 });
    answers['/v1/account/archive'] = () => Response.json({ error: "Your account's records aren't answering: try again in a few minutes" }, { status: 502 });
    await openStorage();
    await eventually(async () => expect(await textOf('account-storage-usage')).toBe('The plan doesn’t include storage. Keep your workspace in your own storage'));

    await click(await find('[data-testid="account-archive"]'));

    await eventually(async () =>
      expect(await textOf('account-storage-error')).toBe("Couldn’t download everything: Your account's records aren't answering: try again in a few minutes"),
    );
    expect(saved).toEqual([]);
  });

  it('gives Download everything back the focus that the browser took from it while it was busy', async () => {
    answers['/v1/account/archive'] = () => Response.json({ error: "Your account's records aren't answering" }, { status: 502 });
    await openStorage();
    const blurred = blurWhenDisabled();
    const download = await find('[data-testid="account-archive"]');
    await press(download);
    await find('[data-testid="account-storage-error"]');
    expect(blurred()).toBe(1);
    await eventually(() => expect(document.activeElement).toBe(download));
  });

  it("says when the service can't tell what the files use", async () => {
    answers['/v1/storage/usage'] = () => Response.json({ error: "Your account's records aren't answering: try again in a few minutes" }, { status: 502 });
    await openStorage();
    await eventually(async () =>
      expect(await textOf('account-storage-error')).toBe("Couldn’t read storage: Your account's records aren't answering: try again in a few minutes"),
    );
    expect(document.querySelector('[data-testid="account-archive"]')).toBeNull();
  });
});

describe("the account's sign-in, for the workspace kept there", () => {
  it('loads no Firebase without a session, and opens Settings → Account to sign in', async () => {
    localStorage.clear();
    const signIn = accountSignIn(ACCOUNT);
    expect(signIn.signedIn()).toBe(false);
    await expect(signIn.token()).resolves.toBeUndefined();

    await expect(signIn.signIn()).resolves.toBe(false);

    expect(fake.started).toBe(0);
    expect(useOverlayStore.getState().activeOverlay).toEqual({ type: 'settings', section: 'account' });
  });

  it("gives the session's token, renewed when asked, and is signed in only with a verified email", async () => {
    const signIn = accountSignIn(ACCOUNT);
    await expect(signIn.token()).resolves.toBe('token-0-for-ada@example.com');
    await expect(signIn.token(true)).resolves.toBe('token-1-for-ada@example.com');
    await expect(signIn.signIn()).resolves.toBe(true);

    fake.verified = false;
    await expect(signIn.signIn()).resolves.toBe(false);
    expect(useOverlayStore.getState().activeOverlay).toEqual({ type: 'settings', section: 'account' });
  });

  it('forgets a session that ended, and signs out', async () => {
    const signIn = accountSignIn(ACCOUNT);
    fake.current = undefined;
    await expect(signIn.token()).resolves.toBeUndefined();
    expect(signIn.signedIn()).toBe(false);

    fake.current = 'ada@example.com';
    localStorage.setItem(SIGNED_IN_KEY, '1');
    await signIn.signOut();
    expect([fake.current, signIn.signedIn()]).toEqual([undefined, false]);
  });

  it('follows the sign-ins and sign-outs of this tab and the others', () => {
    const signIn = accountSignIn(ACCOUNT);
    const changed = vi.fn();
    const stop = signIn.onChange(changed);
    rememberSignIn(false);
    window.dispatchEvent(new StorageEvent('storage', { key: SIGNED_IN_KEY, newValue: '1' }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'another', newValue: '1' }));
    expect(changed).toHaveBeenCalledTimes(2);
    stop();
    rememberSignIn(true);
    expect(changed).toHaveBeenCalledTimes(2);
  });
});

// @vitest-environment jsdom
// The dagboard.ai session's email as the account a cloud drive's sign-in preselects, with a
// build that offers sign-in and a fake of Firebase Auth: none in free use, with no Firebase loaded,
// and only a verified email.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccountAuth } from '../src/account/types.ts';

const ACCOUNT = vi.hoisted(() => ({ apiKey: 'AIzaSyA-fake-key-0123456789', projectId: 'dagboard-test', service: 'https://api.dagboard.ai' }));

vi.mock('../src/account/config.ts', async (importOriginal) => ({ ...(await importOriginal<object>()), ACCOUNT }));

const fake = vi.hoisted(() => ({ current: undefined as string | undefined, verified: true, started: 0, fails: false }));

vi.mock('../src/account/firebase.ts', () => {
  const auth: AccountAuth = {
    current: async () => {
      if (fake.fails) {
        throw new Error('offline');
      }
      return fake.current === undefined ? null : { email: fake.current, verified: fake.verified, idToken: async () => `token-for-${fake.current}` };
    },
    signInWithEmail: async () => expect.unreachable('no sign-in here'),
    createAccount: async () => expect.unreachable('no sign-in here'),
    sendVerification: async () => undefined,
    sendPasswordReset: async () => undefined,
    signOut: async () => undefined,
    deleteAccount: async () => undefined,
  };
  return { accountAuth: () => ((fake.started += 1), auth) };
});

const { rememberSignIn } = await import('../src/account/config.ts');
const { subscriberEmail } = await import('../src/account/access.ts');

afterEach(() => {
  localStorage.clear();
  Object.assign(fake, { current: undefined, verified: true, started: 0, fails: false });
});

describe("the account a drive's sign-in preselects", () => {
  it("is none in a build without sign-in, and none without a session, which loads no Firebase", async () => {
    expect(subscriberEmail(null)).toBeUndefined();
    fake.current = 'ada@example.com';
    await expect(subscriberEmail(ACCOUNT)!()).resolves.toBeUndefined();
    expect(fake.started).toBe(0);
  });

  it("is the session's verified email, and none for an unverified one or a session that can't be read", async () => {
    rememberSignIn(true);
    fake.current = 'ada@example.com';
    const email = subscriberEmail(ACCOUNT)!;
    await expect(email()).resolves.toBe('ada@example.com');

    fake.verified = false;
    await expect(email()).resolves.toBeUndefined();
    fake.verified = true;
    fake.fails = true;
    await expect(email()).resolves.toBeUndefined();
    fake.fails = false;
    fake.current = undefined;
    await expect(email()).resolves.toBeUndefined();
  });
});

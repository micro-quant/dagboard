// The build's account settings and a fake of Firebase Auth, the lazy sign-in module, for the
// managed AI's tests, managed-ai.test.tsx and managed-ai.slow.test.tsx. Their vi.mock factories
// import this module, so it imports none of the modules they mock.
import { expect } from 'vitest';
import type { AccountAuth } from '../src/account/types.ts';

/** The account settings of a build that offers sign-in. */
export const ACCOUNT = { apiKey: 'AIzaSyA-fake-key-0123456789', projectId: 'dagboard-test', service: 'https://api.dagboard.ai' };

/** Who is signed in, and how many times the lazy sign-in module started. */
export const fake = { current: undefined as string | undefined, started: 0 };

const auth: AccountAuth = {
  current: async () => (fake.current === undefined ? null : { email: fake.current, verified: true, idToken: async () => `token-for-${fake.current}` }),
  signInWithEmail: async () => expect.unreachable('no sign-in here'),
  createAccount: async () => expect.unreachable('no sign-in here'),
  sendVerification: async () => undefined,
  sendPasswordReset: async () => undefined,
  deleteAccount: async () => undefined,
  signOut: async () => {
    fake.current = undefined;
  },
};

/** The fake's sign-in module, as `../src/account/firebase.ts` starts it, which counts each start. */
export const accountAuth = () => ((fake.started += 1), auth);

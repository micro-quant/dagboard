// Subscribers' accounts: the Firebase project they sign in to and the account service,
// which the build names (vite/account.ts), or null, where it offers no sign-in. Free use needs no
// account: nothing here loads Firebase or makes a request. The browser remembers only that it has a
// session, so Settings knows to load the lazy sign-in module (firebase.ts) when it opens, and
// otherwise loads it only when someone signs in. The browser tests' build has a fake (APP_ACCOUNT=fake),
// on the app's own origin, which a browser offers only once a test asks it to, so that the
// other tests see a build with no sign-in.
import { accountServiceOf } from './service-origin.ts';

/** What the build names: the Firebase project's public web API key and id, and the account service. */
export type AccountConfig = NonNullable<typeof __ACCOUNT__>;

/** Where a test asks a browser for the fake account: '1' in its localStorage. */
const FAKE_ACCOUNT_KEY = 'dagboard.fake-account';

// The fake, where a test asked for it, with its service on the app's origin. A worker has no localStorage
function fakeAccount(config: AccountConfig): AccountConfig | null {
  try {
    if (localStorage.getItem(FAKE_ACCOUNT_KEY) !== '1') {
      return null;
    }
  } catch {
    return null;
  }
  return { ...config, service: accountServiceOf(config) };
}

/** This build's, or null where it offers no sign-in. */
export const ACCOUNT: AccountConfig | null = __ACCOUNT__?.fake ? fakeAccount(__ACCOUNT__) : __ACCOUNT__;

/** Where the browser remembers that it has a session: the sign-in page and Settings set it, and Sign out clears it. */
export const SIGNED_IN_KEY = 'dagboard.account.signed-in';

/** Google's sign-in page, under the base (vite/account.ts). */
const SIGN_IN_PAGE = 'account-sign-in.html';

const listeners = new Set<() => void>();

/** Calls `listener` when this tab remembers a session or forgets it. */
export function onRememberedSignIn(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether this browser has a session, as far as it remembers. Storage it can't read counts as none. */
export function rememberedSignIn(): boolean {
  try {
    return localStorage.getItem(SIGNED_IN_KEY) === '1';
  } catch {
    return false;
  }
}

/** Remembers that this browser has a session, or that it has none. */
export function rememberSignIn(signedIn: boolean): void {
  try {
    if (signedIn) {
      localStorage.setItem(SIGNED_IN_KEY, '1');
    } else {
      localStorage.removeItem(SIGNED_IN_KEY);
    }
  } catch {
    // Storage it can't write: Settings then loads nothing until someone signs in again
  }
  listeners.forEach((listener) => listener());
}

/** Stands for this origin while `returnPath` resolves a path, so the check needs no page. */
const PLACEHOLDER_ORIGIN = 'https://return.invalid';

/**
 * A path of the app to go back to: `text` if it's a path on this origin, or the base. The text is
 * resolved as the browser would, since its URL parser drops tabs and newlines (`/\t/evil.example`
 * is `//evil.example`), and kept only when it stays on the origin. The resolved path must not start
 * with `//` either: dot segments collapse (`/.//evil.example` resolves to the path
 * `//evil.example`), and the browser reads such a path as another host.
 */
export function returnPath(text: string | null, base: string): string {
  if (text === null || !text.startsWith('/')) {
    return base;
  }
  let url: URL;
  try {
    url = new URL(text, PLACEHOLDER_ORIGIN);
  } catch {
    return base;
  }
  return url.origin === PLACEHOLDER_ORIGIN && !url.pathname.startsWith('//') ? url.pathname + url.search + url.hash : base;
}

/** The sign-in page's URL, under `base`, for Google, coming back to `back`. */
export function googleSignInUrl(base: string, back: string): string {
  return `${base}${SIGN_IN_PAGE}?${new URLSearchParams({ provider: 'google', return: back })}`;
}

// What Google's sign-in page does, apart from Firebase, so tests can run it against a fake.
// Settings opens it with ?provider=google&return=<path>: it starts Firebase's redirect to Google, and
// Firebase brings the browser back to it, with the same query, to finish. Once it has the
// subscriber, Firebase keeps the session in IndexedDB, which the app's page reads, and the page
// goes back to the app's path. A sign-in that fails or that the subscriber leaves says so, with a
// link back, and never starts again by itself.
import { t } from '@microquant/model/core/i18n/locale';
import { rememberSignIn, returnPath } from '../account/config.ts';

/** The two halves of Firebase's redirect sign-in. */
export interface RedirectAuth {
  /** The redirect's outcome once Firebase brings the browser back: the signed-in email, or null when none is pending. */
  result(): Promise<{ email: string } | null>;
  /** Starts the redirect to Google: the page unloads. */
  start(): Promise<void>;
}

/** What the flow uses of the page. */
export interface SignInPage {
  /** The page's query, such as `?provider=google&return=/`. */
  search: string;
  /** The app's home, such as `/~`. */
  base: string;
  /** Goes to `path`, leaving this page out of the history. */
  replace(path: string): void;
  /** Says `message`, with a link back to `path`. */
  show(message: string, path: string): void;
  /** The tab's session storage, where it marks a redirect it started. */
  session: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}

/** Where the page marks that it started a redirect, so that it never starts one again by itself. */
export const STARTED_KEY = 'dagboard.account.sign-in-started';

/** Runs the page: `auth` is null where the build offers no sign-in. */
export async function runSignIn(auth: RedirectAuth | null, page: SignInPage): Promise<void> {
  const query = new URLSearchParams(page.search);
  const back = returnPath(query.get('return'), page.base);
  if (auth === null) {
    page.show(t('This build of dagboard.ai offers no sign-in.'), back);
    return;
  }
  const started = page.session.getItem(STARTED_KEY) !== null;
  page.session.removeItem(STARTED_KEY);
  let result: { email: string } | null;
  try {
    result = await auth.result();
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    page.show(code === 'auth/user-cancelled' || code === 'auth/redirect-cancelled-by-user' ? t('Sign-in was cancelled.') : t('Sign-in didn’t work. Try again from Settings.'), back);
    return;
  }
  if (result !== null) {
    rememberSignIn(true);
    page.replace(back);
    return;
  }
  if (started) {
    page.show(t('Sign-in didn’t finish. Try again from Settings.'), back);
    return;
  }
  if (query.get('provider') !== 'google') {
    page.replace(back);
    return;
  }
  page.session.setItem(STARTED_KEY, '1');
  await auth.start();
}

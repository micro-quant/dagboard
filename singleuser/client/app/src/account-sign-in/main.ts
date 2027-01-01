// The sign-in page, account-sign-in.html: Firebase's redirect sign-in, which needs
// Google's script and the /__/auth/ frame, so the page has its own headers, with no cross-origin
// isolation (vite/account.ts). Firebase keeps the session in IndexedDB, as the app's lazy sign-in
// module (src/account/firebase.ts) reads it, with the same project and authDomain, the app's host.
// With `oauth=authorize` in its query, it's OAuth's consent for an AI client instead (consent.ts):
// sign-in with Google, GitHub or an email, then the client's request. It speaks the
// language chosen in the app, which it starts with before anything shows.
import { initializeApp } from '@firebase/app';
import {
  browserPopupRedirectResolver, connectAuthEmulator, getRedirectResult, GithubAuthProvider, GoogleAuthProvider, indexedDBLocalPersistence, initializeAuth,
  sendPasswordResetEmail, signInWithEmailAndPassword, signInWithRedirect, signOut, type Auth, type User,
} from '@firebase/auth';
import { CONSENT_QUERY, CONSENT_VALUE } from '@microquant/contracts/account-oauth';
import { t } from '@microquant/model/core/i18n/locale';
import { appBaseUrl } from '../app-origin.ts';
import { ACCOUNT } from '../account/config.ts';
import type { Session } from '../account/types.ts';
import { startLocale } from '../locale.ts';
import { HOME_SEGMENT } from '../home-path.ts';
import { runConsent, type ConsentAuth } from './consent.ts';
import { consentView } from './consent-view.ts';
import { runSignIn, type RedirectAuth } from './flow.ts';

let started: Auth | undefined;

function firebaseAuth(): Auth | null {
  if (ACCOUNT === null) {
    return null;
  }
  started ??= (() => {
    const app = initializeApp({ apiKey: ACCOUNT.apiKey, projectId: ACCOUNT.projectId, authDomain: location.host });
    // The resolver goes to each redirect call, not here: given here, Safari loads Google's script
    // and frame as the page starts, even for a sign-in by email
    const auth = initializeAuth(app, { persistence: indexedDBLocalPersistence });
    if (ACCOUNT.fake) {
      connectAuthEmulator(auth, new URL(appBaseUrl()).origin, { disableWarnings: true });
    }
    return auth;
  })();
  return started;
}

function redirectAuth(): RedirectAuth | null {
  const auth = firebaseAuth();
  if (auth === null) {
    return null;
  }
  return {
    async result() {
      const credential = await getRedirectResult(auth, browserPopupRedirectResolver);
      return credential === null ? null : { email: credential.user.email ?? '' };
    },
    async start() {
      await signInWithRedirect(auth, new GoogleAuthProvider(), browserPopupRedirectResolver);
    },
  };
}

const session = (user: User): Session => ({ email: user.email ?? '', verified: user.emailVerified, idToken: (force) => user.getIdToken(force) });

function consentAuth(): ConsentAuth | null {
  const auth = firebaseAuth();
  if (auth === null) {
    return null;
  }
  return {
    async finish() {
      await getRedirectResult(auth, browserPopupRedirectResolver);
    },
    async current() {
      await auth.authStateReady();
      const user = auth.currentUser;
      if (!user) {
        return null;
      }
      if (!user.emailVerified) {
        // The email may have been verified since: a new token then says so. A sign-in that ended
        // since signs out instead
        await user.reload().catch(() => undefined);
        if (auth.currentUser !== user) {
          return null;
        }
        if (user.emailVerified) {
          await user.getIdToken(true).catch(() => undefined);
        }
      }
      return session(user);
    },
    async start(provider) {
      await signInWithRedirect(auth, provider === 'github' ? new GithubAuthProvider() : new GoogleAuthProvider(), browserPopupRedirectResolver);
    },
    async signInWithEmail(email, password) {
      return session((await signInWithEmailAndPassword(auth, email, password)).user);
    },
    async sendPasswordReset(email) {
      await sendPasswordResetEmail(auth, email);
    },
    async signOut() {
      await signOut(auth);
    },
  };
}

const main = document.querySelector('main')!;

/** The app's home, which its links lead to: the root is the site's landing page. */
const home = `${import.meta.env.BASE_URL}${HOME_SEGMENT}`;

// In the language chosen in the app, once its catalog has loaded (locale.ts)
function start(): void {
  document.title = t('Sign in · dagboard.ai');
  if (new URLSearchParams(location.search).get(CONSENT_QUERY) === CONSENT_VALUE) {
    void runConsent(consentAuth(), {
      search: location.search,
      service: ACCOUNT?.service ?? location.origin,
      view: consentView(main, home, (url) => location.assign(url)),
      session: sessionStorage,
    });
  } else {
    const status = document.getElementById('status')!;
    const link = document.getElementById('back') as HTMLAnchorElement;
    status.textContent = t('Signing in…');
    link.textContent = t('Back to dagboard.ai');
    void runSignIn(redirectAuth(), {
      search: location.search,
      base: home,
      replace: (path) => location.replace(path),
      show: (message, path) => {
        status.textContent = message;
        link.href = path;
        link.hidden = false;
      },
      session: sessionStorage,
    });
  }
}

const locale = startLocale();
if (locale === undefined) start();
else void locale.then(start, start);

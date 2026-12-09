/// <reference types="vite/client" />

// The sx and styles props of @mantine/emotion, which ui-core's components use
import type {} from '@microquant/ui-kit/emotion.ts';

declare global {
  /** The app's version, from its package.json, or the release's build, which Vite defines (vite.config.ts). */
  const __APP_VERSION__: string;
  /** The release this is, in the release build, or null. */
  const __RELEASE__: { build: string; schema: number } | null;
  /** Where the Pyodide host's assets are, under the base. */
  const __PYODIDE_PATH__: string;
  /** Where each environment release's assets are, under the base, by the release's name, in the release build; empty otherwise. */
  const __PYODIDE_RELEASES__: Record<string, string>;
  /** Where the webR host's assets are, under the base. */
  const __WEBR_PATH__: string;
  /** Where each environment release's webR assets are, under the base, by the release's name, in the release build; empty otherwise. */
  const __WEBR_RELEASES__: Record<string, string>;
  /**
   * Pyodide's own files outside the app, in a release built with PYODIDE_SOURCE=cdn: their
   * folder, a fallback, and the SHA-256 the release pins for each. Null where they're in the assets.
   */
  const __PYODIDE_CDN__: import('@microquant/pyodide-host/relay').PinnedFiles | null;
  /** The Sentry DSN that error reports go to, or null, when the build sends none (vite/reports.ts). */
  const __SENTRY_DSN__: string | null;
  /** The Plausible site that page views count for, or null, when the build counts nothing. */
  const __PLAUSIBLE_DOMAIN__: string | null;
  /** The cloud drives the app offers, or null for none, which APP_DRIVES names (vite/drives.ts). */
  const __DRIVES__: 'fake' | null;
  /**
   * Subscribers' accounts, or null where the build offers no sign-in (vite/account.ts): the
   * Firebase project's public web API key and id, and the account service's origin.
   */
  const __ACCOUNT__: { apiKey: string; projectId: string; service: string; fake?: true } | null;
  /** dagboard.ai's hosted relay's origin, or null where the build has none (vite/relay.ts). */
  const __RELAY__: string | null;
  /**
   * The one-click sign-ins to the git hosts, or null for none (vite/git-sign-in.ts): the
   * GitHub App's client ID and name, with the account service's exchange, and the GitLab application's ID.
   */
  const __GIT_SIGN_IN__: { github?: { clientId: string; app: string; exchange: string }; gitlab?: { clientId: string } } | null;
}

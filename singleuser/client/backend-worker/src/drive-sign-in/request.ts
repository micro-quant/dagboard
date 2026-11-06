// A provider's sign-in request: the URL of its authorization endpoint that the sign-in's window
// goes to, with OAuth 2.0 in the browser and no server of ours, since the single-user edition
// has none to hold a client secret.
//
// A provider with a token endpoint, as OneDrive's, Dropbox's and GitLab's, gives a code, which the
// window turns into tokens with PKCE (tokens.ts): the request carries the S256 challenge of a
// random verifier that only the window keeps, so a code caught on its way back is no use without
// it. A provider without one, as Google's, gives the access token itself. The state, random too,
// is what the app's sign-in page answers with, so that the window takes only its own sign-in's
// answer.

/** How the user signs in to a drive: the app's client with it, and the drive's OAuth 2.0 endpoints. */
export interface DriveSignInConfig {
  /** The app's client ID with the drive. */
  clientId: string;
  /** The drive's authorization endpoint, where the user signs in. */
  authorize: string;
  /**
   * The drive's token endpoint, which turns the sign-in's code into tokens, with PKCE, and renews
   * them: none for a drive whose sign-in gives the access token itself, as Google's does.
   */
  token?: string;
  /** The scopes the app asks for, space-separated. */
  scope: string;
  /** The sign-in's other parameters, such as Dropbox's `token_access_type`. */
  params?: Readonly<Record<string, string>>;
  /** The refresh's other fields, such as GitLab's `redirect_uri`. */
  refreshFields?: Readonly<Record<string, string>>;
  /**
   * The parameter that names the account to preselect, such as Google's and Microsoft's
   * `login_hint`: none for a drive that takes no hint, as Dropbox.
   */
  hint?: string;
  /**
   * The drive's own picker, for a drive whose folders the app sees only once the user picks them:
   * the page that sends its window back to the app's sign-in page with the folder picked, as
   * `picked` and `name`, or `error`.
   */
  picker?: string;
}

/**
 * The URL the sign-in's window goes to: the provider's authorization endpoint, asking for a code
 * with PKCE's `codeChallenge` where there is one, and otherwise for the access token itself.
 * `email`, the user's dagboard.ai session's, goes as the provider's `hint`, where it takes one, so
 * that it preselects that account: it's only a hint, since the provider still asks for consent the
 * first time and the user can pick another account.
 */
export function authorizeUrl(config: DriveSignInConfig, redirect: string, state: string, codeChallenge?: string, email?: string): string {
  const url = new URL(config.authorize);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: redirect,
    response_type: codeChallenge === undefined ? 'token' : 'code',
    // A GitHub App's permissions are its own, so it asks for no scope
    ...(config.scope !== '' && { scope: config.scope }),
    state,
    ...(codeChallenge !== undefined && { code_challenge: codeChallenge, code_challenge_method: 'S256' }),
    ...config.params,
    ...(email !== undefined && config.hint !== undefined && { [config.hint]: email }),
  }).toString();
  return url.href;
}

const base64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

/** `bytes` random bytes, in base64url. */
export const random = (bytes: number): string => base64url(crypto.getRandomValues(new Uint8Array(bytes)));

/** PKCE's S256 challenge for `verifier`. */
export async function challenge(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}

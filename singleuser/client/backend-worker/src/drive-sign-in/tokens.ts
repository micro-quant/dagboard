// A provider's token endpoint, which turns the sign-in's code into tokens, with PKCE's verifier,
// and renews them with the refresh token. The window calls it itself, from the browser, with the
// app's client ID and no client secret, and sends it nothing else.

import { Code } from '@microquant/api-core';
import { failure, Unreachable } from './errors.ts';
import type { DriveSignInConfig } from './request.ts';
import { scopeOf, type Session } from './session.ts';

/** What a call to the token endpoint needs besides its fields. */
export interface TokenRequest {
  /** Calls the endpoint. */
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  /** The provider's name, as a sentence says it. */
  name: string;
  /** When a token that lasts `seconds` expires, in ms. */
  expiry: (seconds: unknown) => number;
}

/**
 * The tokens the provider's token endpoint answers `fields` with. Rejects with Unreachable where it
 * can't be reached, and with PERMISSION_DENIED where it refuses. The scopes are the provider's
 * answer's, or else `scope`, those asked for, and the refresh token is the answer's, or else the
 * one `fields` sent, for a provider that keeps it as it renews.
 */
export async function requestTokens(
  { fetch, name, expiry }: TokenRequest, config: DriveSignInConfig, fields: Record<string, string>, scope?: string,
): Promise<Session> {
  let response: Response;
  try {
    response = await fetch(config.token!, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: config.clientId, ...fields }).toString(),
    });
  } catch (err) {
    throw new Unreachable(`The app couldn't reach ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (response.status >= 500) {
    throw new Unreachable(`${name} answered ${response.status} to the app's sign-in`);
  }
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok || typeof body.access_token !== 'string' || body.access_token === '') {
    const said = typeof body.error_description === 'string' ? body.error_description : typeof body.error === 'string' ? body.error : String(response.status);
    throw failure(Code.PERMISSION_DENIED, `${name} refused the app's sign-in: ${said}`);
  }
  const refresh = typeof body.refresh_token === 'string' ? body.refresh_token : fields.refresh_token;
  return {
    access: body.access_token, expires: expiry(body.expires_in), ...(refresh !== undefined && { refresh }),
    ...scopeOf(typeof body.scope === 'string' && body.scope !== '' ? body.scope : scope),
  };
}

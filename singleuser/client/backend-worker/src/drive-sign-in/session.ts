// A sign-in as the window keeps it: the access token, when it expires, and, where the provider
// gives them, the refresh token and the scopes granted. Each is kept as JSON in the window's
// storage (stored.ts), and read back only once it has an access token and an expiry.

/** A provider's sign-in, as the window keeps it. */
export interface Session {
  /** The access token. */
  access: string;
  /** When it expires, in ms. */
  expires: number;
  /** The refresh token, which renews it, where the provider gives one. */
  refresh?: string;
  /** The scopes granted, space-separated, where the provider says or the sign-in asked. */
  scope?: string;
}

/** A sign-in as it was kept, or undefined when it isn't one. */
export function sessionOf(kept: unknown): Session | undefined {
  const { access, expires, refresh, scope } = (kept ?? {}) as Partial<Record<keyof Session, unknown>>;
  if (typeof access !== 'string' || access === '' || typeof expires !== 'number') {
    return undefined;
  }
  return { access, expires, ...(typeof refresh === 'string' && refresh !== '' && { refresh }), ...scopeOf(scope) };
}

/** The scopes to keep, where there are any. */
export const scopeOf = (scope: unknown): Pick<Session, 'scope'> => (typeof scope === 'string' && scope !== '' ? { scope } : {});

/**
 * When a token the provider says lasts `seconds` expires, in ms from `now`: in an hour where the
 * provider doesn't say, or says something that isn't a positive number.
 */
export function expiresAt(now: number, seconds: unknown): number {
  const lasts = Number(seconds);
  return now + (Number.isFinite(lasts) && lasts > 0 ? lasts : 3600) * 1000;
}

/** The access token the monoserver gets for the sign-in: none once it has expired, or with no sign-in. */
export const accessOf = (session: Session | undefined, now: number): string | undefined =>
  (session !== undefined && session.expires > now ? session.access : undefined);
